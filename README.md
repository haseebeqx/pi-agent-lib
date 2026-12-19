# pi-agent-lib

A deliberately small library that makes the [Pi SDK](https://pi.dev) easy to use for application agents.

It is not a new agent framework. Pi remains the engine; this package provides a small, opinionated application boundary around it.

## Why this exists

AI can generate a thin Pi wrapper quickly. The value of this package is not the amount of code it replaces; it is the shared contract and maintained set of decisions it provides:

- **A stable application API** so agent code is not coupled directly to session setup details.
- **Two deliberate operating modes**: isolated application agents and full Pi coding agents with normal resources and settings.
- **Lifecycle ownership** for sessions, cancellation, cleanup, shared model state, and one-shot agents.
- **Observability hooks** through session events, named agents, run results, and duration metadata, with runtime-level event routing for multi-agent applications.
- **Explicit capabilities**: tools and skills must be deliberately granted rather than discovered implicitly.
- **An incremental escape hatch** through the underlying Pi session when an application needs lower-level control.

If all you need is a few lines around `createAgentSession`, using Pi directly may be the better choice. This library is intended for applications that want consistent isolation, lifecycle behavior, observability hooks, and conventions across one or more agents without adopting a larger framework.

The package deliberately stays small. Its goal is not to hide Pi or accumulate orchestration features prematurely, but to turn recurring application-level decisions into a tested, documented interface.

## Install

```bash
npm install @haseebeqx/pi-agent-lib @earendil-works/pi-coding-agent
```

`@earendil-works/pi-coding-agent` is a peer dependency (requires `>=0.99.1`), so you control which
Pi version you run against — npm installs it automatically if it is not already in your project.

## Create an agent

```ts
import { agent, defineTool } from "@haseebeqx/pi-agent-lib";
import { Type } from "typebox";

const lookup = defineTool({
  name: "lookup",
  label: "Lookup",
  description: "Look up a topic",
  parameters: Type.Object({ topic: Type.String() }),
  async execute(_id, { topic }) {
    return {
      content: [{ type: "text", text: `Information about ${topic}` }],
      details: {},
    };
  },
});

const researcher = await agent({
  name: "researcher",
  instructions: "Research the user's topic and report evidence clearly.",
  tools: [lookup],
});

try {
  const result = await researcher.run("Research SQLite WAL mode");
  console.log(result.text);
} finally {
  researcher.dispose();
}
```

Pi selects the first authenticated model unless `model` or `modelId` is supplied.

## Coding agents

`codingAgent()` provides normal Pi coding-agent behavior programmatically. It loads Pi's global and project settings, extensions, skills, prompt templates, and `AGENTS.md` context; uses the standard coding prompt and tools; and appends your instructions to that prompt.

```ts
import { codingAgent } from "@haseebeqx/pi-agent-lib";

const coder = await codingAgent({
  instructions: "Make the requested code change and run focused tests.",
  cwd: process.cwd(),
  modelId: "openai/gpt-5.4",
  thinking: "high",
});
```

Custom application tools are added alongside Pi's built-in and extension tools:

```ts
const coder = await codingAgent({
  cwd: process.cwd(),
  instructions: "Finish by submitting the structured report.",
  tools: [submitReport],
  excludeTools: ["bash"],
});
```

Use `resources` to add resource paths or disable individual discovery categories. Advanced applications can inject `resourceLoader`, `settingsManager`, and `sessionManager` directly.

## Durable agents (experimental)

Use the optional `@haseebeqx/pi-agent-lib/durable` entry point for
[`@earendil-works/pi-durable`](https://www.npmjs.com/package/@earendil-works/pi-durable)
conversations that survive process restarts. The normal entry point does not load these dependencies.
The adapter supports versions `>1.0.0` and is tested against the latest durable dependencies;
it requires Node.js `>=22.19.0`.

```bash
npm install @earendil-works/pi-durable@latest @earendil-works/pi-ai@latest @earendil-works/chord@latest
```

```ts
import { durableAgent } from "@haseebeqx/pi-agent-lib/durable";
import { createModels } from "@earendil-works/pi-ai/models";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const models = createModels();
models.setProvider(openaiProvider()); // OPENAI_API_KEY
const researcher = await durableAgent({
  name: "researcher",
  storage: await openNodeSqliteStorage("./research.sqlite"),
  models,
  agent: {
    model: { provider: "openai", modelId: "gpt-5.4" },
    instructions: "Research the user's topic and report evidence clearly.",
  },
});

try {
  const result = await researcher.run("Research SQLite WAL mode", {
    requestId: "research-sqlite-1", // retrying this ID reuses the durable submission
  });
  console.log(result.text);
} finally {
  await researcher.dispose();
}
```

Reopening the same storage preserves the root conversation and its configuration, and resumes
unfinished work by default (`resume: false` disables automatic resume on open). `agent` supplies
initial configuration only; use `researcher.conversation.configure()` to change an existing agent.
Reinstall the same registry extensions and supply models on every open. One process must own a
storage at a time. The agent owns its harness and storage; always await `close()` or `dispose()`.
Closing preserves pending work; `abort()` explicitly stops it.

`submit()` returns a native durable submission for admission without waiting. `run()` waits for
that submission's answer and returns its text, answer messages, duration, and durable receipt.
An unanswered input throws `DurableRunError` with its receipt. Prompt options support `requestId`,
`whenBusy`, and a Chord `context`; cancelling a wait does not abort already admitted work.

This is a separate API, not an `AgentSession` or `SessionManager` adapter. Use native durable
`registry`, `settings`, and `env` options for tools and execution environments, and
`watchEvents()` for native durable events (stop the returned stream when finished).
Pi session tools, skills, resource discovery, and `AgentSessionEvent` callbacks are not translated.
The `harness` and `conversation` handles remain available for advanced control.
Supply models from the current pi-ai runtime; the older 0.99.1 runtime
used by existing session agents is not compatible with the durable model interface.

## Several agents

Use an agent runtime to share model setup, defaults, events, cancellation, and cleanup:

```ts
import { createAgentRuntime } from "@haseebeqx/pi-agent-lib";

const agents = await createAgentRuntime({
  modelId: "openai/gpt-5.4",
  thinking: "high",
  onEvent(name, event) {
    console.log(name, event.type);
  },
});

try {
  const plan = await agents.run({
    name: "planner",
    instructions: "Create a plan.",
  }, "Plan the requested change");

  const worker = await agents.agent({
    name: "worker",
    instructions: "Execute the supplied plan.",
    coreTools: ["read", "edit", "write", "bash"],
  });
  await worker.prompt(plan.text);
} finally {
  agents.dispose();
}
```

`agents.run()` is for one-shot work. `agents.agent()` creates a reusable session.

## Structured output

Many application agents exist to produce one structured value. `outputTool()` creates the submit tool and the slot it fills; `runForOutput()` runs until the model submits a valid value:

```ts
import { isolatedAgent, outputTool } from "@haseebeqx/pi-agent-lib";

const judgment = outputTool({
  name: "submit_judgment",
  parameters: judgmentJsonSchema,
  validate: JudgmentSchema.parse, // throw to reject; a zod parse works directly
});

const judge = await isolatedAgent({ instructions, tools: [judgment.tool] });
try {
  const { output } = await judge.runForOutput(prompt, judgment, {
    nudge: "Call submit_judgment exactly once.", // default names the tool
    maxNudges: 1,      // default: two attempts total
    maxOutputCalls: 3, // a model that keeps resubmitting is stopped
    timeoutMs: 10 * 60_000,
  });
} finally {
  judge.dispose();
}
```

- A rejected value goes back to the model as a tool error with the validation message, so it can correct itself in the same run.
- The first valid call gets a short "Recorded" reply; later calls get an explicit STOP reply, and the latest valid value wins.
- An attempt without a valid value is followed by the nudge in the same session. A limit abort keeps a value already recorded.
- Provider errors are not nudged: they propagate (after `retry`, when set). Exhausting the nudges throws `OutputError` with the attempt count, rejection messages, and the last trace.
- One `outputTool()` belongs to one agent at a time; it is not safe to share across agents running concurrently.

`runForOutput(agent, prompt, output, options)` is also exported as a function and works with anything exposing `run(text, options)`.

## Run limits and retries

Pi's agent loop has no turn cap, so a looping or stalled model would hang `run()`. Limits apply per attempt and stop the run with a typed `RunAbortedError` (`reason`: `max_turns`, `max_tool_calls`, `timeout`, or `signal`) carrying the partial result:

```ts
import { RunAbortedError } from "@haseebeqx/pi-agent-lib";

const result = await agent.run(prompt, {
  maxTurns: 25,
  maxToolCalls: 50,
  maxToolCallsPerTool: { web_search: 10 },
  timeoutMs: 10 * 60_000,
  signal: request.signal,
  retry: {
    delaysMs: [7_500, 15_000, 30_000, 60_000, 120_000],
    isRetryable: error => !/401|403/.test(String(error)),
    onRetry: ({ retry, delayMs, error }) => log(`retry ${retry} in ${delayMs}ms: ${error}`),
  },
});
```

`retry` is application-level backoff on top of Pi's own short provider retries (`retries`). It re-sends the same prompt in the same session after a thrown error or a turn that ended with a provider error; limit and signal aborts are never retried. Without `retry`, a provider-error stop resolves with `stopReason: "error"`; pass `throwOnError: true` to get a `RunFailedError` instead (implied while `retry` is set).

## Run results

`run()` returns more than text:

| Field | Meaning |
| --- | --- |
| `text`, `messages`, `durationMs` | Final assistant text, the run's new messages, wall time |
| `trace` | Turns, tool calls (args, results, errors, durations), Pi retries, last stop reason |
| `stopReason`, `errorMessage` | How the last assistant turn ended |
| `usage` | Input/output/cache tokens and `costUsd`, summed over the run |
| `model` | `provider/model-id` that ran |
| `attempts` | Attempts including application retries |

For logs, `trace: line => …` on the agent options receives one compact line per notable event (turns, tool calls, tool errors, provider retries). `formatEvent()` and `clip()` are exported for custom sinks.

## Long-lived sessions

Chat-style applications (one agent per browser session) get a few lifecycle helpers:

- `agent.isBusy`: a prompt or run is in flight (Pi rejects a second prompt without `streamingBehavior`).
- `agent.model` and `agent.messageCount`, without reaching into `agent.session`.
- `eventBuffer: 200` on the agent options keeps recent events; `agent.subscribe(listener, { replay: true })` delivers them first, so a reconnecting client can catch up. `agent.recentEvents()` returns them.
- `await agent.close()` aborts in-flight work, removes every listener added through `agent.subscribe()`, and disposes the session. It never throws.

## Models and credentials

`checkModel("anthropic/claude-haiku-5-5")` resolves the selector and checks credentials without building an agent or spending a model call, so a bad configuration fails before any work starts. `sharedModelRuntime()` returns one model runtime per process for applications that build many short-lived agents (for example a fresh agent per item); pass `{ refresh: true }` after a login.

### Extension-registered providers (no `models.json` entry)

Some tools register their provider through a Pi extension instead of writing `models.json` — for example [muse-inference](https://github.com/meta-models/muse-inference), whose `pi.mjs` calls `pi.registerProvider("muse-inference", …)` and only activates when `MUSE_INFERENCE_PI_MODEL` is set (as `muse-inference serve pi` does). `modelId` resolution happens after extensions are loaded, so such a model works without a `models.json` entry:

```ts
process.env.MUSE_INFERENCE_PI_MODEL = JSON.stringify({
  baseUrl: "http://127.0.0.1:8000/v1", id: "glimmer_1_5",
  contextWindow: 131072, maxTokens: 32768,
  reasoningEfforts: ["low", "medium", "high", "xhigh"], input: ["text"],
});

// Coding mode: the extension is discovered from ~/.pi/agent/extensions/
// (where `muse-inference serve pi` symlinks it).
const coder = await codingAgent({ modelId: "muse-inference/glimmer_1_5", instructions: "…" });

// Isolated mode: load the extension explicitly (no discovery).
const local = await isolatedAgent({
  modelId: "muse-inference/glimmer_1_5",
  instructions: "…",
  isolatedResources: { extensionPaths: ["/path/to/muse_inference/pi.mjs"] },
});
```

The local server must be running (`muse-inference serve`). Without the extension (or a `models.json` entry), `muse-inference/glimmer_1_5` fails with Pi's "not found" error. `flushExtensionProviderRegistrations(runtime, resourceLoader)` is exported for callers that resolve models against a custom resource loader.

## Scripted agents for tests

`scriptedAgent()` is a `PiAgent` backed by a script instead of a model. It calls the real tools' `execute()`, emits the same session events, and honours limits, retries, and output tools, so application code can be tested deterministically and run offline:

```ts
import { scriptedAgent } from "@haseebeqx/pi-agent-lib";

const agent = scriptedAgent({
  tools: [judgment.tool],
  script: [
    [{ text: "I forgot the tool." }],                                  // run 1
    [{ tool: "submit_judgment", args: { status: "cited" } }],          // run 2 (the nudge)
  ],
});
const { output } = await agent.runForOutput("judge", judgment);
assert.equal(agent.prompts.length, 2);
```

Steps are `{ tool, args }`, `{ text }`, `{ providerError }` (a provider-error stop), `{ throws }` (a failing prompt), and `{ stall: true }` (waits until aborted, for timeouts). `script` may also be a function of `{ prompt, runIndex }`.

## Test and validate agents

`runAgentEvals()` runs black-box cases against a fresh agent each time, captures Pi tool/turn/retry traces, and separates agent failures from validation failures. Repeated runs and pass-rate thresholds make nondeterministic behavior explicit instead of hiding it in a single green run.

```ts
import {
  agentValidator,
  assertAgentEvals,
  codingAgent,
  noToolErrors,
  runAgentEvals,
  toolCalled,
} from "@haseebeqx/pi-agent-lib";
import { access } from "node:fs/promises";

const report = await runAgentEvals({
  name: "fixer smoke tests",
  runs: 3,
  minimumPassRate: 2 / 3,
  timeoutMs: 10 * 60_000,
  createAgent: ({ runIndex }) => codingAgent({
    cwd: fixtureDirectories[runIndex], // prepare one isolated fixture per run
    instructions: "Make the requested change and verify it.",
  }),
  cases: [{
    name: "writes the required report",
    prompt: "Diagnose the fixture and write report.json.",
    validators: [
      toolCalled("read"),
      noToolErrors(),
      agentValidator("report exists", async ({ runIndex }) => {
        try {
          await access(`${fixtureDirectories[runIndex]}/report.json`);
          return true;
        } catch {
          return "report.json was not created";
        }
      }),
    ],
  }],
});

assertAgentEvals(report); // throws a CI-friendly summary when the threshold fails
```

Validators receive the final `RunResult` and an `AgentRunTrace`, so applications can check output, tool arguments/results, artifacts, test commands, profiler evidence, or domain-specific mechanical gates. Built-ins include `outputIncludes`, `outputMatches`, `toolCalled`, `noToolErrors`, and `durationAtMost`. Validator exceptions are recorded as failed checks rather than losing the rest of the report. `PiAgent` satisfies the small `AgentEvalTarget` contract directly; larger application pipelines can expose the same `run`/optional lifecycle interface. Set `concurrency` only when cases use independent fixtures; the fixture-safe default is one.

This layer deliberately does not force an LLM judge or a sandbox vendor. A validator may call a judge model when semantic grading is appropriate, while deterministic tests and application-owned isolation remain first-class.

## Isolated application agents

`agent()` remains isolated by default for backward compatibility. It does not discover global or repository-local Pi resources, and built-in tools remain explicit. `isolatedAgent()` is the descriptive alias:

```ts
import { isolatedAgent } from "@haseebeqx/pi-agent-lib";

const researcher = await isolatedAgent({
  instructions: "Research the supplied topic.",
  coreTools: ["read"],
  skills: [researchSkill],
});
```

You can also select behavior with `mode: "coding" | "isolated"`.

Load explicit Pi extensions into isolated agents with `isolatedResources`. Nothing is discovered, and extension-registered tools stay inactive unless their names (or `*` patterns) are listed in `extensionTools`:

```ts
const coder = await isolatedAgent({
  instructions: "Apply the lint rules.",
  isolatedResources: {
    extensionFactories: [lintExtension],
    extensionPaths: ["./extensions/report.ts"],
    extensionTools: ["lint_check", "report*"],
  },
});
```

## Existing Pi applications

`PiAgent` intentionally provides `prompt()`, `subscribe()`, `abort()`, and `dispose()` so existing Pi SDK code can adopt the library incrementally. The underlying session remains available as `agent.session` as an escape hatch.

## Scope

The library focuses on:

- isolated application agents and full Pi coding agents
- normal Pi resource discovery with application instructions appended
- custom resource, settings, and session manager injection
- explicit and extension-provided tools and skills
- shared model runtime and model selection
- event subscription and useful run results
- shared multi-agent defaults and cleanup
- structured output, run limits, application retries, and scripted test agents

Deployment, TUI integration, and multi-agent supervision remain outside the package until real applications demonstrate a repeated need. The evaluation API stays intentionally runner-agnostic: sandbox and fixture ownership belong to the application.
