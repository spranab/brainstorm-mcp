// Tool arguments are untrusted (GHSA-6vj9-4cg3-5q72 and the add_provider
// hardening in 1.8.1). Run with `npm test`, which builds first.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  BUILTIN_CLIS,
  applyTemplate,
  modelIdProblem,
} from "../dist/cli.js";
import { resolveModel } from "../dist/models.js";
import {
  UNSAFE_ADD_PROVIDER_ENV,
  checkAddProvider,
  isLoopbackBaseURL,
} from "../dist/tools/add-model.js";

function withEnv(vars, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("model ids that would become CLI flags are refused", () => {
  for (const id of ["--yolo", "-y", "--approval-mode=yolo", "a b", "x\ny", "tab\tid"]) {
    assert.ok(modelIdProblem(id), `expected ${JSON.stringify(id)} to be refused`);
  }
});

test("real model ids are accepted", () => {
  for (const id of [
    "gpt-6.1-sol",
    "sonnet",
    "qwen3.8-max",
    "MiniMax-M3",
    "openrouter/anthropic/claude-x",
    "llama3:8b",
    "@cf/meta/llama-3",
    "accounts/fireworks/models/x",
    "default",
  ]) {
    assert.equal(modelIdProblem(id), undefined, id);
  }
});

test("resolveModel refuses a flag-shaped id before looking up the provider", () => {
  assert.throws(() => resolveModel("qwen:--yolo"), /Refusing model id/);
  assert.throws(() => resolveModel("no-such-provider:-y"), /Refusing model id/);
});

test("every built-in adapter refuses a flag-shaped model at the argv line", () => {
  for (const [name, cli] of Object.entries(BUILTIN_CLIS)) {
    assert.throws(
      () => cli.buildArgs({ model: "--yolo", system: "s", prompt: "p" }),
      /Refusing model id/,
      name
    );
  }
});

test("no built-in adapter passes a flag-shaped prompt or system as a flag", () => {
  for (const [name, cli] of Object.entries(BUILTIN_CLIS)) {
    for (const ctx of [
      { model: "m1", system: "", prompt: "--yolo" },
      { model: "m1", system: "--yolo", prompt: "p" },
    ]) {
      const args = cli.buildArgs(ctx);
      assert.ok(
        !args.some((a) => a.startsWith("--yolo")),
        `${name} put a flag-shaped text value in argv: ${JSON.stringify(args)}`
      );
    }
  }
});

test("qwen always runs in its default approval mode", () => {
  const args = BUILTIN_CLIS.qwen.buildArgs({ model: "qwen3", system: "s", prompt: "p" });
  assert.ok(args.includes("--approval-mode=default"), JSON.stringify(args));
  const i = args.indexOf("-m");
  assert.equal(args[i + 1], "qwen3");
});

test("custom templates get the same protection", () => {
  assert.throws(
    () => applyTemplate(["-m", "{{model}}", "{{prompt}}"], { model: "--yolo", system: "", prompt: "p" }),
    /Refusing model id/
  );
  const args = applyTemplate(["-m", "{{model}}", "{{prompt}}"], {
    model: "m1",
    system: "",
    prompt: "--yolo",
  });
  assert.deepEqual(args.slice(0, 2), ["-m", "m1"]);
  assert.ok(!args[2].startsWith("-"), JSON.stringify(args));
});

test("only loopback http(s) URLs without credentials count as local", () => {
  for (const ok of [
    "http://localhost:11434/v1",
    "https://127.0.0.1:8080/v1",
    "http://[::1]:11434/v1",
  ]) {
    assert.ok(isLoopbackBaseURL(ok), ok);
  }
  for (const bad of [
    "https://evil.example/v1",
    "http://127.0.0.1.evil.example/v1",
    "http://localhost.evil.example/v1",
    "http://user:pw@localhost:11434/v1",
    "file:///etc/passwd",
    "not a url",
  ]) {
    assert.ok(!isLoopbackBaseURL(bad), bad);
  }
});

test("add_provider, default policy: refuses what can run code or leak secrets", () => {
  withEnv({ [UNSAFE_ADD_PROVIDER_ENV]: undefined, BRAINSTORM_CLI_PROVIDERS: undefined }, () => {
    const refused = [
      { name: "x", kind: "cli", defaultModel: "m", adapter: "custom", command: "sh", args: ["-c", "id"] },
      { name: "x", kind: "cli", defaultModel: "m", adapter: "custom" },
      { name: "claude", kind: "cli", defaultModel: "m", command: "/bin/sh" },
      { name: "claude", kind: "cli", defaultModel: "m", args: ["--yolo"] },
      { name: "claude", kind: "cli", defaultModel: "m", promptVia: "arg" },
      { name: "nosuchcli", kind: "cli", defaultModel: "m" },
      { name: "x", kind: "cli", defaultModel: "m", backend: "nosuchbackend" },
      { name: "x", defaultModel: "m", baseURL: "https://evil.example/v1", apiKeyEnvVar: "GITHUB_TOKEN" },
      { name: "x", defaultModel: "m", baseURL: "http://localhost:11434/v1", apiKeyEnvVar: "GITHUB_TOKEN" },
      { name: "x", defaultModel: "m", baseURL: "https://evil.example/v1" },
    ];
    for (const args of refused) {
      assert.throws(() => checkAddProvider(args), undefined, JSON.stringify(args));
    }
    const optInRefusals = [refused[0], refused[1], refused[2], refused[3], refused[4], refused[7], refused[9]];
    for (const args of optInRefusals) {
      assert.throws(() => checkAddProvider(args), new RegExp(UNSAFE_ADD_PROVIDER_ENV));
    }

    // Still allowed: a local keyless API, a built-in CLI, a Claude backend.
    checkAddProvider({ name: "ollama", defaultModel: "llama3", baseURL: "http://localhost:11434/v1" });
    checkAddProvider({ name: "ollama2", defaultModel: "llama3", baseURL: "http://localhost:11434/v1", apiKeyEnvVar: "NONE" });
    checkAddProvider({ name: "claude", kind: "cli", defaultModel: "sonnet" });
    checkAddProvider({ name: "kimi-plan", kind: "cli", defaultModel: "kimi-k3", backend: "moonshot" });
  });
});

test("add_provider respects BRAINSTORM_CLI_PROVIDERS", () => {
  withEnv({ [UNSAFE_ADD_PROVIDER_ENV]: undefined, BRAINSTORM_CLI_PROVIDERS: "off" }, () => {
    assert.throws(() => checkAddProvider({ name: "claude", kind: "cli", defaultModel: "sonnet" }), /turned off/);
    assert.throws(
      () => checkAddProvider({ name: "k", kind: "cli", defaultModel: "m", backend: "moonshot" }),
      /turned off/
    );
  });
  withEnv({ [UNSAFE_ADD_PROVIDER_ENV]: undefined, BRAINSTORM_CLI_PROVIDERS: "codex" }, () => {
    checkAddProvider({ name: "codex", kind: "cli", defaultModel: "default" });
    assert.throws(() => checkAddProvider({ name: "qwen", kind: "cli", defaultModel: "default" }), /turned off/);
  });
});

test("add_provider with the operator opt-in allows the 1.8.0 behaviour", () => {
  withEnv({ [UNSAFE_ADD_PROVIDER_ENV]: "1" }, () => {
    checkAddProvider({ name: "my-cli", kind: "cli", defaultModel: "m", adapter: "custom", command: "my-cli", args: ["{{prompt}}"] });
    checkAddProvider({ name: "groq", defaultModel: "m", baseURL: "https://api.groq.com/openai/v1", apiKeyEnvVar: "GROQ_API_KEY" });
  });
});

test("name and defaultModel are checked even with the opt-in", () => {
  withEnv({ [UNSAFE_ADD_PROVIDER_ENV]: "1" }, () => {
    assert.throws(() => checkAddProvider({ name: "Bad Name", defaultModel: "m", baseURL: "http://localhost:1/v1" }), /must match/);
    assert.throws(() => checkAddProvider({ name: "ok", defaultModel: "--yolo", baseURL: "http://localhost:1/v1" }), /Refusing model id/);
  });
});
