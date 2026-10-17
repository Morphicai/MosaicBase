import { createInstance } from '@module-federation/enhanced/runtime';

/** One official runtime instance per host, never one per SDK or HTTP request. */
export function createModuleLoader({ target, plugins = [], trace = () => {} }) {
  const runtime = createInstance({ name: `mosaic_demo_consumer_${target}`, remotes: [], plugins });
  const registered = new Map();
  const failed = new Set(), loaded = new Set();
  return async definition => {
    if (!definition?.enabled) throw new Error('MF 未配置或已停用');
    const previous = registered.get(definition.name);
    if (previous && previous !== definition.entry) throw new Error('MF 地址已变，请刷新页面或重启 Node 宿主。');
    if (!previous || (failed.has(definition.name) && !loaded.has(definition.name))) {
      // Explicit retry of a never-loaded remote clears rejected manifest promises.
      // Never replace successfully loaded code or change an entry in a live host.
      runtime.registerRemotes([{ name: definition.name, entry: definition.entry }], { force: Boolean(previous) });
      registered.set(definition.name, definition.entry);
      failed.delete(definition.name);
    }
    trace({ event: 'mf', name: definition.key, entry: definition.entry });
    const expose = definition.expose.replace(/^\.\//, '');
    try {
      const module = await runtime.loadRemote(`${definition.name}/${expose}`);
      loaded.add(definition.name);
      return module;
    } catch (error) {
      failed.add(definition.name);
      throw error;
    }
  };
}
