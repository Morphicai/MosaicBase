/** Only mapping, load, instance lifetime and errors. No version/dependency framework. */
export function createManager({ config, loadModule, context, report = () => {} }) {
  const instances = new Map();
  const created = [];
  let closed = false;

  async function getFactory(capability) {
    if (closed) throw new Error('Shell 已结束，请重新启动。');
    const key = config.bindings[capability];
    const definition = config.modules[key];
    if (!definition || !definition.enabled) throw new Error(`能力未配置或已停用：${capability}`);
    const module = await loadModule(definition);
    if (typeof module?.createSdk !== 'function') throw new Error(`MF 缺少 createSdk：${key}`);
    return module.createSdk;
  }

  function getSdk(capability) {
    if (closed) return Promise.reject(new Error('Shell 已结束，请重新启动。'));
    if (!instances.has(capability)) {
      report(capability, 'loading');
      const pending = getFactory(capability)
        .then(factory => factory(context(capability)))
        .then(async sdk => {
          if (!sdk) throw new Error(`SDK 创建失败：${capability}`);
          if (closed) { await sdk.dispose?.(); throw new Error('Shell 已结束。'); }
          created.push(sdk);
          report(capability, 'ready');
          return sdk;
        })
        .catch(error => {
          instances.delete(capability); // Explicit retry can use the same mapping again.
          report(capability, 'error', error.message);
          throw error;
        });
      instances.set(capability, pending);
    }
    return instances.get(capability);
  }

  async function dispose() {
    if (closed) return;
    closed = true;
    await Promise.allSettled([...instances.values()]);
    const errors = [];
    for (const sdk of created.reverse()) {
      try { await sdk.dispose?.(); } catch (error) { errors.push(error); }
    }
    created.length = 0;
    instances.clear();
    if (errors.length) throw new AggregateError(errors, '部分 SDK 释放失败');
  }
  return { getSdk, dispose };
}
