/**
 * 系统初始化状态的模块级单例。
 *
 * 为什么需要这个：`App.js` 里 `checkSystemStatus()` 判断"要不要跳转 /setup"
 * 是一条异步链路（等 `setupApi.getStatus()` 响应），而 `CategoryProvider`
 * 等其它挂在 `<Router>` 外层、依赖 `useAuth().isAuthenticated` 判断是否发请求
 * 的组件，走的是另一条完全独立、不等待前者的链路——`isAuthenticated` 只看
 * `localStorage` 里有没有 `access-token` 字符串，不管这个 token 是否对应
 * 一个真正通过了后端初始化检查的会话。
 *
 * 后果：全新环境（或者浏览器残留了旧环境的 token）访问时，系统还没被判定为
 * "已初始化"，`CategoryContext` 已经抢先发出 `CategoryService.list()` 请求，
 * 命中 `InitializationGuard` 的 403，在用户还没看到 /setup 页面之前就先弹出
 * 两条"系统尚未初始化"的错误提示——这是一个真实的时序 bug，不是后端问题。
 *
 * 修复方式：把 `App.js` 已经算出来的"系统初始化检查是否完成、结果是什么"
 * 提升成一个模块级单例（跟 `storage.js` 用 `window.dispatchEvent` 广播变化
 * 的既有模式一致），任何组件（尤其是挂在 Router 外层、可能比 App 内部状态
 * 更早触发副作用的 Provider）都可以订阅它，在"还没检查完"或"确认未初始化"
 * 时不发起需要认证的请求，而不是只看 `isAuthenticated` 这一个不完整的条件。
 */

const EVENT_NAME = "systemInitializationStatusChange";

let state = {
    // 是否已经完成过一次系统初始化状态检查（不管结果是什么）
    checked: false,
    // 检查结果：系统是否已初始化。checked=false 时这个值没有意义，
    // 消费方必须先看 checked，不能只看 initialized
    initialized: false,
};

/**
 * 由 `App.js` 的 `checkSystemStatus()` 在拿到 `/setup/status` 响应后调用，
 * 广播最新的初始化状态给所有订阅方。
 */
export function setSystemInitializationStatus(initialized) {
    state = { checked: true, initialized };
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: state }));
}

/** 同步读取当前状态，供组件挂载时的首次判断使用（不需要等事件） */
export function getSystemInitializationStatus() {
    return state;
}

/** 订阅状态变化，返回取消订阅函数（配合 useEffect 的 cleanup） */
export function subscribeSystemInitializationStatus(callback) {
    const handler = (event) => callback(event.detail);
    window.addEventListener(EVENT_NAME, handler);
    return () => window.removeEventListener(EVENT_NAME, handler);
}
