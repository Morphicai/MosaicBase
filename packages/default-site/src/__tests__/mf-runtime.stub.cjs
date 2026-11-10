/**
 * 单元测试不启动真实模块联邦宿主:site-kit 浏览器平台链在模块加载时只需要
 * runtime 的接口形状。jest 27 无法解析 @module-federation/enhanced 及其
 * .pnpm 内部依赖的 exports 子路径,这里提供形状兼容的桩;真实 MF 加载由
 * 浏览器验收(default-site acceptance / 4.2 双组合联测)覆盖。
 */
module.exports = {
  createInstance() {
    return {
      registerRemotes() {},
      loadRemote() {
        return Promise.reject(new Error('MF runtime is stubbed in unit tests'));
      },
      destroy() {
        return Promise.resolve();
      },
    };
  },
};
