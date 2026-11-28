import type { Bootstrap, Disposable, LoadModule, ShellOptions } from './contracts';

type Instance = object & Disposable;
type Job = { controller: AbortController; result: Promise<Instance> };
export function createManager({ bootstrap, loadModule, contextFor, timeoutMs, report, contractMajors }: {
  bootstrap: Bootstrap; loadModule: LoadModule;
  contextFor: (key: string, signal: AbortSignal) => unknown;
  timeoutMs: number; report?: ShellOptions['report']; contractMajors?: Readonly<Record<string, number>>;
}) {
  const jobs = new Map<string, Job>();
  const created: Array<{ key: string; sdk: Instance; job: Job }> = [];
  let closed = false, disposal: Promise<void> | undefined;
  function getSdk(key: string): Promise<Instance> {
    if (closed) return Promise.reject(new Error('Shell scope is closed'));
    const existing = jobs.get(key);
    if (existing) return existing.result;
    const definition = Object.hasOwn(bootstrap.bindings, key) ? bootstrap.modules[bootstrap.bindings[key]] : undefined;
    if (!definition?.enabled || definition.target !== bootstrap.target)
      return Promise.reject(new Error(`Capability is missing, disabled or has wrong target: ${key}`));
    if (contractMajors && Object.hasOwn(contractMajors, key) && contractMajors[key] !== definition.contractMajor)
      return Promise.reject(new Error(`Capability contract is incompatible: ${key}`));
    const controller = new AbortController();
    const job = { controller } as Job;
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    const timer = setTimeout(() => controller.abort(new Error(`Capability loading timed out: ${key}`)), timeoutMs);
    const work = Promise.resolve().then(async () => {
      const module = await loadModule(definition) as { createSdk?: (context: unknown) => Instance | Promise<Instance> };
      controller.signal.throwIfAborted();
      if (typeof module?.createSdk !== 'function') throw new Error(`MF must export createSdk: ${definition.key}`);
      const sdk = await module.createSdk(contextFor(key, controller.signal));
      if (!sdk || !['object', 'function'].includes(typeof sdk)) throw new Error(`SDK factory returned no instance: ${key}`);
      if (closed || controller.signal.aborted) {
        await sdk.dispose?.();
        throw controller.signal.reason || new Error('Shell scope is closed');
      }
      created.push({ key, sdk, job });
      return sdk;
    });
    report?.(key, 'loading');
    job.result = Promise.race([work, aborted]).then(sdk => {
      report?.(key, 'ready'); return sdk;
    }).catch(error => {
      controller.abort(error);
      if (jobs.get(key) === job) jobs.delete(key);
      report?.(key, 'error', error);
      throw error;
    }).finally(() => clearTimeout(timer));
    jobs.set(key, job);
    return job.result;
  }
  function dispose(beforeDispose?: (key: string, sdk: Instance) => void | Promise<void>): Promise<void> {
    if (disposal) return disposal;
    closed = true;
    const ready = new Set(created.map(entry => entry.job));
    for (const job of jobs.values()) if (!ready.has(job)) job.controller.abort(new Error('Shell scope is closed'));
    disposal = (async () => {
      const errors = [];
      for (const { key, sdk, job } of created.splice(0).reverse()) {
        try { await beforeDispose?.(key, sdk); } catch (error) { errors.push(error); }
        job.controller.abort(new Error('Shell scope is closed'));
        try { await sdk.dispose?.(); } catch (error) { errors.push(error); }
      }
      jobs.clear();
      if (errors.length) throw new AggregateError(errors, 'Some Shell resources failed to close');
    })();
    return disposal;
  }
  return { getSdk, dispose };
}
