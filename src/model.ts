import {
  ModelRuntime,
  resolveCliModel,
  type ResourceLoader,
} from "@earendil-works/pi-coding-agent";

export async function createModelRuntime(): Promise<ModelRuntime> {
  return ModelRuntime.create();
}

let shared: Promise<ModelRuntime> | undefined;

/**
 * One model runtime per process, created on first use. Use it instead of
 * createModelRuntime() when many short-lived agents are built (for example a
 * fresh agent per item) so each does not reload models and credentials.
 * Pass `{ refresh: true }` to drop the cached runtime, such as after a login.
 */
export function sharedModelRuntime(options: { refresh?: boolean } = {}): Promise<ModelRuntime> {
  if (options.refresh || !shared) {
    const created = ModelRuntime.create();
    shared = created;
    created.catch(() => {
      if (shared === created) shared = undefined;
    });
  }
  return shared;
}

/**
 * Register providers queued by extension loading into `runtime`.
 *
 * Extensions (including `muse-inference`'s `pi.mjs`, which registers the
 * `muse-inference` provider instead of writing `models.json`) only queue
 * their `pi.registerProvider()` calls while the resource loader loads them;
 * Pi normally flushes that queue when the session's extension runner binds,
 * which is after model selection. Flush it here so `resolveModel()` can see
 * extension-registered models. Returns registration errors (empty when all
 * registrations succeeded) instead of throwing, so one broken extension
 * does not block models from other providers.
 */
export function flushExtensionProviderRegistrations(runtime: ModelRuntime, resourceLoader: ResourceLoader): string[] {
  const extensionRuntime = resourceLoader.getExtensions().runtime;
  const errors: string[] = [];
  const flush = <T>(pending: readonly T[], register: (entry: T) => void) => {
    for (const entry of pending) {
      try {
        register(entry);
      } catch (error) {
        errors.push(`Extension "${(entry as { extensionPath?: string }).extensionPath ?? "<unknown>"}" error: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };
  flush(extensionRuntime.pendingProviderRegistrations, entry => runtime.registerProvider(entry.name, entry.config as never));
  extensionRuntime.pendingProviderRegistrations = [];
  flush(extensionRuntime.pendingNativeProviderRegistrations, entry => runtime.registerNativeProvider(entry.provider));
  extensionRuntime.pendingNativeProviderRegistrations = [];
  flush(extensionRuntime.pendingVirtualModelRegistrations, entry => runtime.registerVirtualModel(entry.definition));
  extensionRuntime.pendingVirtualModelRegistrations = [];
  return errors;
}

export function resolveModel(runtime: ModelRuntime, modelId?: string): any {
  if (!modelId) return undefined;
  const resolved = resolveCliModel({ cliModel: modelId, modelRuntime: runtime });
  if (resolved.error) throw new Error(resolved.error);
  return resolved.model;
}

export interface ModelCheck {
  /** The resolved Pi model object. */
  model: any;
  /** provider/model-id. */
  label: string;
}

/**
 * Fail fast on a bad model selector or missing credentials without building
 * an agent or spending a model call. Throws with a readable message.
 */
export async function checkModel(modelId: string, runtime?: ModelRuntime): Promise<ModelCheck> {
  const modelRuntime = runtime ?? await sharedModelRuntime();
  const model = resolveModel(modelRuntime, modelId);
  if (!model) throw new Error(`Model "${modelId}" could not be resolved`);
  const provider: string = model.provider;
  const authenticated = modelRuntime.hasConfiguredAuth(provider) ||
    (await modelRuntime.checkAuth(provider)) !== undefined;
  if (!authenticated) {
    throw new Error(`No credentials for provider "${provider}" (model "${modelId}"). Log in with Pi or set the provider's API key.`);
  }
  return { model, label: `${provider}/${model.id}` };
}
