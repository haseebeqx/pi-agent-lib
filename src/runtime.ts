import { ModelRuntime, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { createAgent, PiAgent } from "./agent.js";
import type { AgentOptions, RunOptions, RunResult, ThinkingLevel } from "./types.js";

export interface AgentRuntimeOptions {
  model?: any;
  modelId?: string;
  thinking?: ThinkingLevel;
  retries?: number;
  cwd?: string;
  onEvent?: (agentName: string, event: AgentSessionEvent) => void;
}

export type RuntimeAgentOptions = Omit<AgentOptions, "runtime">;

/** Shared defaults and model state for applications that create several agents. */
export class AgentRuntime {
  readonly modelRuntime: ModelRuntime;
  private readonly agents = new Set<PiAgent>();

  private constructor(
    modelRuntime: ModelRuntime,
    private readonly options: AgentRuntimeOptions,
  ) {
    this.modelRuntime = modelRuntime;
  }

  static async create(options: AgentRuntimeOptions = {}): Promise<AgentRuntime> {
    // Do not resolve modelId here: extension-registered providers (e.g.
    // muse-inference) only become visible once an agent's extensions are
    // loaded, which happens in createAgent(). Deferring lets a runtime-level
    // modelId resolve per agent, after that agent's extensions are flushed.
    return new AgentRuntime(await ModelRuntime.create(), options);
  }

  async agent(options: RuntimeAgentOptions): Promise<PiAgent> {
    const name = options.name ?? "agent";
    const instance = await createAgent({
      ...options,
      name,
      cwd: options.cwd ?? this.options.cwd,
      runtime: this.modelRuntime,
      model: options.model ?? (options.modelId ? undefined : this.options.model),
      modelId: options.modelId ?? this.options.modelId,
      thinking: options.thinking ?? this.options.thinking,
      retries: options.retries ?? this.options.retries,
      onEvent: event => {
        this.options.onEvent?.(name, event);
        options.onEvent?.(event);
      },
    });
    this.agents.add(instance);
    return instance;
  }

  /** Create, run, and dispose a one-shot agent. */
  async run(options: RuntimeAgentOptions, prompt: string, runOptions?: RunOptions): Promise<RunResult> {
    const instance = await this.agent(options);
    try {
      return await instance.run(prompt, runOptions);
    } finally {
      instance.dispose();
      this.agents.delete(instance);
    }
  }

  async abort(): Promise<void> {
    await Promise.allSettled([...this.agents].map(agent => agent.abort()));
  }

  dispose(): void {
    for (const agent of this.agents) agent.dispose();
    this.agents.clear();
  }
}

export const createAgentRuntime = AgentRuntime.create;
