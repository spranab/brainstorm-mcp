# Changelog

## 1.8.1

**Security fixes. Upgrade if you run 1.6.0 or later with a CLI provider, or any version with `add_provider` available to the model.**

- **A model id can no longer become a CLI flag** ([GHSA-6vj9-4cg3-5q72](https://github.com/spranab/brainstorm-mcp/security/advisories/GHSA-6vj9-4cg3-5q72), 1.6.0–1.8.0). The model id in `models` or `synthesizer` (`provider:model`) went to the CLI as its own argument, so `qwen:--yolo` started Qwen Code in auto-approve mode, where the prompt could run shell commands and edit files. Model ids that start with `-` or contain whitespace or control characters are now refused, both when they are parsed and where they are put into argv. Prompt and system text passed as an argument can't be read as a flag either. Qwen Code now always runs with `--approval-mode=default`. Reported by Dmitry Sergeev ([@SergeevDmitry](https://github.com/SergeevDmitry)), found with [mcp-scanner](https://github.com/devlab-group/mcp-scanner).
- **`add_provider` is limited by default** ([GHSA-5gvh-53pq-g68c](https://github.com/spranab/brainstorm-mcp/security/advisories/GHSA-5gvh-53pq-g68c), 1.0.0–1.8.0). A tool call could start any program (the `custom` adapter, or a `command` override; 1.6.0+) or send any environment variable as a bearer token to a URL of the caller's choosing (`baseURL` + `apiKeyEnvVar`; 1.0.0+). By default the tool now adds only an API on this machine with no key, or a built-in CLI adapter or Claude CLI backend that `BRAINSTORM_CLI_PROVIDERS` allows. The rest needs `BRAINSTORM_ALLOW_UNSAFE_ADD_PROVIDER=1`. Provider names must match `^[a-z0-9][a-z0-9_-]{0,31}$`. The tool is now annotated destructive and open-world. Providers in the config file are unaffected.
- Tests: `npm test` (Node's built-in runner, no new dependencies).

## 1.8.0

**Support for the latest models; fixes defaults that had stopped working.**

- **Default models updated:** `openai` → `gpt-6.1-sol`, `gemini` → `gemini-3.8-flash`,
  `deepseek` → `deepseek-flash`, `moonshot` → `kimi-k3`, `minimax` → `MiniMax-M3`,
  `glm` → `glm-5.3`, `qwen` → `qwen3.8-max`. `gemini-2.5-*` now returns 404 for new users, and
  DeepSeek no longer lists `deepseek-chat`/`deepseek-reasoner` (announced for retirement; they are
  still routed today but shouldn't be relied on). Moonshot's docs report Kimi K2.x as retired.
- **New `xai` provider** (Grok, `grok-4.7`) via `XAI_API_KEY` (`GROK_API_KEY` is accepted as an alias). `qwen` is now also detected from
  `DASHSCOPE_API_KEY`.
- **GPT-6 family** (`gpt-6-astra`, `gpt-6-sol`, `gpt-6.1-sol`, `gpt-6-luna`): the 1.7.0 name check
  already covers them; the new default `openai` model is `gpt-6.1-sol`.
- **Per-model request table** (`src/params.ts`) generalises the 1.7.0 shape check and keeps its
  retry-with-the-other-shape safety net. **Thinking models** (Kimi K3, Gemini 3.x, DeepSeek V4, Grok 4+, GLM-5+, MiniMax M3+, Qwen 3.5+)
  are sent no `temperature` (provider default) and an 8192 output cap, since reasoning tokens count
  against it — Kimi K3 and GLM-5.3 return empty replies (`finish_reason: length`) under a small cap.
  Previously a 4096 cap could do the same; that failure now says the reasoning budget was
  likely exhausted.
- Inline `<think>…</think>` blocks (MiniMax, R1-style distills) are stripped from replies.
- `provider:default` now resolves to the provider's default model for API providers (it used to send
  the literal string `default`). Providers in a config file may omit `model` when a default is known.
- CLI failures now report the actual `ERROR:` lines instead of the tail of an echoed prompt.
- Cost estimates added for GPT-5.5, the GPT-6 family, DeepSeek V4, Qwen3.8 Max and Grok 4.7. Models
  without a published price (e.g. Gemini 3.x) still use the generic fallback.
- `gemini` and `qwen` CLI adapters no longer pin a model; the CLI picks its own default.

## 1.7.0

**GPT-6 support.**

OpenAI's GPT-6 ships under the model id `gpt-6-astra` (there is no plain `gpt-6`). It takes the
same request shape as gpt-5.x: `max_completion_tokens`, default temperature only. brainstorm gated
that shape on a `gpt-5` / o-series name check, so `openai:gpt-6-astra` was sent the legacy
parameters and failed with a 400.

- The name check now covers `gpt-5` through `gpt-9` and the o-series.
- If the API rejects the parameter shape anyway (a model newer than the check, or a proxy that
  speaks only one dialect), the call is retried once with the other shape instead of failing the
  debate. New model names no longer need a release to work.
- Cost estimates know `gpt-5.5`, `gpt-5.5-pro`, `gpt-5.6-{luna,sol,terra}` and `gpt-6-astra`.
- `openai:gpt-6-astra`, `openai:gpt-5.6-{luna,sol,terra}` and `openai:gpt-5.5` verified end to end.

## 1.6.0

**CLI providers — debate on a subscription instead of API credits.**

A third transport alongside API and hosted mode. brainstorm can now shell out to agent CLIs
installed on your machine, so debates run on a plan you already pay for.

- Any supported CLI found on your `PATH` is registered automatically at startup — no configuration
  needed. Use it as `claude:sonnet`, `codex:default`, and so on.
- Built-in adapters: `claude` and `codex` (verified), plus `gemini`, `cursor-agent`, `opencode`,
  `qwen`, `kimi`, and `droid` (modelled on vendor docs — flags may need adjusting; `list_providers`
  and the startup log say which is which).
- `custom` adapter runs any other CLI from an argv template with `{{model}}`, `{{system}}`,
  `{{prompt}}`, and `{{outfile}}` placeholders.
- `backend` option points the Claude CLI at a vendor's Anthropic-compatible endpoint, so Moonshot
  (Kimi), MiniMax, and Z.ai (GLM) coding plans can join a debate. Tokens are read from the
  environment at call time and never stored in config.
- CLI calls run with tools disabled and a read-only sandbox where supported — they generate text,
  they don't touch your repo. Provider API-key env vars are stripped from the child process so the
  CLI falls back to subscription auth rather than billing credits.
- Cost estimates count CLI models as free: `~$0.0000 (2 of 3 via CLI subscriptions)`.

New env vars: `BRAINSTORM_CLI_PROVIDERS` (`auto` / `off` / adapter list), `BRAINSTORM_PREFER_CLI`,
`BRAINSTORM_CLI_TIMEOUT_MS`.

Also adds known base URLs and env-var detection for `moonshot`, `minimax`, `glm`, and `qwen` as
ordinary metered API providers.

`add_provider` accepts `kind: "cli"` with `adapter` / `backend` / `command` / `args`.
`list_providers` reports transport, verification status, and whether each CLI is on your PATH.

## 1.5.7

Raise the per-call timeout from 2 to 5 minutes — gpt-5.x reasoning models can run long on rich
prompts.

## 1.5.6

Drop `temperature` for gpt-5.x and o-series reasoning models, which reject any non-default value.

## 1.5.4 – 1.5.5

Add `mcpName` for the Official MCP Registry; packaging fixes.

## 1.5.3

Prepare for Anthropic MCP Directory submission.
