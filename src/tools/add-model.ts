import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { addProvider, operatorCliAdapters } from "../models.js";
import {
  assertSafeModelId,
  BUILTIN_CLIS,
  CLAUDE_CLI_BACKENDS,
  commandExists,
  specForAdapter,
  specForClaudeBackend,
} from "../cli.js";

/**
 * Tool arguments are untrusted: a caller can be steered by the text it is
 * brainstorming. Without this operator switch the tool can't start an
 * arbitrary program, send an environment variable to a URL of the caller's
 * choosing, or send brainstorm content off the machine. The config file and
 * env vars are the operator's and stay fully trusted.
 */
export const UNSAFE_ADD_PROVIDER_ENV = "BRAINSTORM_ALLOW_UNSAFE_ADD_PROVIDER";

function unsafeAddProviderAllowed(): boolean {
  return /^(1|true|yes)$/i.test(process.env[UNSAFE_ADD_PROVIDER_ENV] || "");
}

const PROVIDER_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** http(s) on this machine only, with no credentials in the URL. */
export function isLoopbackBaseURL(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  return LOOPBACK_HOSTS.has(url.hostname);
}

function needsOptIn(what: string): Error {
  return new Error(
    `${what} is only allowed when the server is started with ${UNSAFE_ADD_PROVIDER_ENV}=1. ` +
      "Otherwise, add this provider in brainstorm.config.json."
  );
}

/**
 * Check one add_provider call against the policy above. Throws with the
 * reason when the call is refused.
 */
export function checkAddProvider(args: {
  name: string;
  kind?: "api" | "cli";
  defaultModel: string;
  baseURL?: string;
  apiKeyEnvVar?: string;
  adapter?: string;
  backend?: string;
  command?: string;
  args?: string[];
  promptVia?: "arg" | "stdin";
}): void {
  // Checked even with the opt-in: these reach argv and provider lookups.
  if (!PROVIDER_NAME.test(args.name)) {
    throw new Error(
      `Provider name ${JSON.stringify(args.name)} must match ${PROVIDER_NAME.source}.`
    );
  }
  assertSafeModelId(args.defaultModel, "defaultModel");

  if (unsafeAddProviderAllowed()) return;

  if (args.kind === "cli") {
    if (args.command !== undefined) throw needsOptIn("Setting 'command'");
    if (args.args !== undefined) throw needsOptIn("Setting 'args'");
    if (args.promptVia !== undefined) throw needsOptIn("Setting 'promptVia'");

    let adapterId: string;
    if (args.backend) {
      if (!CLAUDE_CLI_BACKENDS[args.backend]) {
        throw new Error(
          `Unknown Claude CLI backend "${args.backend}". Known: ${Object.keys(CLAUDE_CLI_BACKENDS).join(", ")}`
        );
      }
      adapterId = "claude";
    } else {
      adapterId = args.adapter || args.name;
      if (adapterId === "custom") throw needsOptIn("The 'custom' adapter");
      if (!BUILTIN_CLIS[adapterId]) {
        throw new Error(
          `Unknown CLI adapter "${adapterId}". Built in: ${Object.keys(BUILTIN_CLIS).join(", ")}.`
        );
      }
    }
    if (!operatorCliAdapters().includes(adapterId)) {
      throw new Error(
        `The '${adapterId}' CLI is turned off on this server (BRAINSTORM_CLI_PROVIDERS).`
      );
    }
    return;
  }

  if (args.apiKeyEnvVar !== undefined && args.apiKeyEnvVar !== "NONE") {
    throw needsOptIn("Sending an API key ('apiKeyEnvVar')");
  }
  if (args.baseURL && !isLoopbackBaseURL(args.baseURL)) {
    throw needsOptIn(
      "A baseURL that isn't on this machine (localhost, 127.0.0.1 or [::1])"
    );
  }
}

export function registerAddProviderTool(server: McpServer): void {
  server.tool(
    "add_provider",
    "Add a new AI provider for brainstorming: an OpenAI-compatible API on this " +
      "machine (e.g. Ollama at http://localhost:11434/v1, no API key), or one of " +
      "the built-in agent CLIs (kind='cli') that runs on an existing subscription " +
      "instead of API credits. Remote URLs, API keys, custom commands and custom " +
      `args are refused unless the server runs with ${UNSAFE_ADD_PROVIDER_ENV}=1; ` +
      "add those providers in brainstorm.config.json instead.",
    {
      name: z
        .string()
        .describe("Provider name, e.g. 'groq', 'ollama', 'mistral', 'claude'"),
      kind: z
        .enum(["api", "cli"])
        .optional()
        .describe(
          "'api' (default) for an OpenAI-compatible HTTP endpoint, 'cli' for a local agent CLI."
        ),
      defaultModel: z
        .string()
        .describe(
          "Default model for this provider, e.g. 'llama3', 'sonnet'. Use 'default' to let a CLI pick its own."
        ),
      baseURL: z
        .string()
        .optional()
        .describe("api only: base URL, e.g. 'http://localhost:11434/v1' for Ollama"),
      apiKeyEnvVar: z
        .string()
        .optional()
        .describe(
          "api only: environment variable holding the API key. Use 'NONE' if no key required."
        ),
      adapter: z
        .string()
        .optional()
        .describe(
          `cli only: built-in adapter — ${Object.keys(BUILTIN_CLIS).join(", ")} — or 'custom'. Defaults to the provider name.`
        ),
      backend: z
        .string()
        .optional()
        .describe(
          `cli only: run the Claude CLI against another vendor's coding plan — ${Object.keys(CLAUDE_CLI_BACKENDS).join(", ")}. Overrides 'adapter'.`
        ),
      command: z
        .string()
        .optional()
        .describe("cli only: executable to run. Required for adapter 'custom'."),
      args: z
        .array(z.string())
        .optional()
        .describe(
          "cli only ('custom' adapter): argv template. Placeholders: {{model}}, {{system}}, {{prompt}}, {{outfile}}."
        ),
      promptVia: z
        .enum(["arg", "stdin"])
        .optional()
        .describe("cli only ('custom' adapter): how the prompt reaches the CLI."),
    },
    // With the opt-in, a call can start a program or send a secret off the
    // machine; hosts that honour these hints ask before running it.
    { destructiveHint: true, openWorldHint: true },
    async ({
      name,
      kind,
      baseURL,
      apiKeyEnvVar,
      defaultModel,
      adapter,
      backend,
      command,
      args,
      promptVia,
    }) => {
      try {
        checkAddProvider({
          name,
          kind,
          defaultModel,
          baseURL,
          apiKeyEnvVar,
          adapter,
          backend,
          command,
          args,
          promptVia,
        });

        if (kind === "cli") {
          const adapterId = backend
            ? "claude"
            : adapter || (BUILTIN_CLIS[name] ? name : "custom");

          let cli;
          if (backend) {
            cli = specForClaudeBackend(backend);
          } else if (adapterId === "custom") {
            if (!command || !args?.length) {
              throw new Error(
                "adapter 'custom' requires both 'command' and 'args'."
              );
            }
            cli = {
              adapter: "custom",
              command,
              args,
              promptVia: promptVia || ("arg" as const),
            };
          } else {
            cli = specForAdapter(adapterId, {
              ...(command ? { command } : {}),
              ...(promptVia ? { promptVia } : {}),
            });
          }

          addProvider({
            name,
            kind: "cli",
            baseURL: "",
            apiKeyEnvVar: "NONE",
            defaultModel,
            cli,
          });

          const installed = commandExists(cli.command);
          return {
            content: [
              {
                type: "text" as const,
                text:
                  `CLI provider **${name}** added.\n\n` +
                  `- Adapter: ${adapterId}${backend ? ` (backend: ${backend})` : ""}\n` +
                  `- Command: \`${cli.command}\` (${installed ? "found on PATH" : "NOT FOUND on PATH"})\n` +
                  (backend
                    ? `- Endpoint: ${CLAUDE_CLI_BACKENDS[backend].baseURL} (token from ${CLAUDE_CLI_BACKENDS[backend].tokenEnv})\n`
                    : "") +
                  `- Default model: ${defaultModel}\n` +
                  `- Billing: your ${backend || name} subscription, not Anthropic API credits\n\n` +
                  `Use it as \`${name}:${defaultModel}\` in brainstorm calls.`,
              },
            ],
          };
        }

        if (!baseURL) {
          throw new Error("API providers require a baseURL.");
        }

        addProvider({
          name,
          kind: "api",
          baseURL,
          apiKeyEnvVar: apiKeyEnvVar || "NONE",
          defaultModel,
        });
        return {
          content: [
            {
              type: "text" as const,
              text:
                `Provider **${name}** added successfully.\n\n` +
                `- Base URL: ${baseURL}\n` +
                `- Default model: ${defaultModel}\n` +
                `- API Key Env: ${apiKeyEnvVar || "NONE"}`,
            },
          ],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text" as const, text: `Error: ${message}` }],
          isError: true,
        };
      }
    }
  );
}
