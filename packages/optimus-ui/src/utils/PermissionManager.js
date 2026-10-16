/**
 * 权限管理工具
 *
 * 提供权限相关的工具函数和管理功能。
 *
 * `App.js` 在路由初始化时调 `setUserPermissions()` 喂数据；页面只在 routes
 * 就绪后才挂载，所以任何组件读到的都是已填好的那份。
 *
 * **它一度没有任何调用方**（只被喂数据、没人查询），按钮级判定就是在这里接上的。
 * 判定委托给 `canAny` → `@mosaic-base/permission`，与 optimus-api 守卫同一份实现。
 *
 * ⚠️ **这不是安全边界。** `routes.js` 编译进 bundle，权限码本来就是公开的；
 * 真正的门在后端 `@Perm` / `@RequireSuperAdmin`。这里只解决"别让人白点一次"。
 */

import {
  getAllPermissionCodes,
  generateCASLRules,
  canAny
} from '../constants/routes.js';

/**
 * 权限管理器类
 */
class PermissionManager {
  constructor() {
    this.userPermissions = [];
    this.caslRules = [];
  }

  /**
   * 设置用户权限
   * @param {Array} permissions 权限编码数组
   */
  setUserPermissions(permissions) {
    this.userPermissions = permissions || [];
    this.caslRules = generateCASLRules(this.userPermissions);
    return this;
  }

  /**
   * 检查用户是否有指定权限
   *
   * 判定委托给 `canAny`(→ `@mosaic-base/permission`),**不能用 includes**:
   * 用户持有的多半是通配码(`platform:content:*`),字符串相等永远比不中。
   *
   * @param {string} permissionCode 具体三段码,如 'platform:content:read'
   * @returns {boolean} 是否有权限
   */
  hasPermission(permissionCode) {
    return canAny(this.userPermissions, [permissionCode]);
  }

  /**
   * 批量检查权限
   * @param {Array} permissionCodes 权限编码数组
   * @returns {Object} 权限检查结果
   */
  hasPermissions(permissionCodes) {
    const result = {};
    permissionCodes.forEach(code => {
      result[code] = this.hasPermission(code);
    });
    return result;
  }

  // canAccessRoute / getAccessibleRoutes 已删除:它们读的是 `route.code`,
  // 那个字段随三段码迁移一起去掉了(路由现在声明 `requires` 数组)。留着只会
  // 对任何输入都返回 false/空数组——一个静默给错答案的权限函数比没有更糟。
  // 需要这两件事请直接用 constants/routes 的 `canAccessRoute` / `getReactRoutes`。

  /**
   * 获取用户的按钮权限（已废弃）
   * @deprecated 按钮级别权限控制已移除，请在组件内部基于菜单权限控制
   * @param {string} module 模块名称（可选）
   * @returns {Object|Array} 空对象或空数组
   */
  getButtonPermissions(module = null) {
    console.warn('getButtonPermissions 已废弃：按钮级别权限控制已移除，请在组件内部基于菜单权限控制');
    return module ? [] : {};
  }

  /**
   * 获取CASL规则
   * @returns {Array} CASL规则数组
   */
  getCASLRules() {
    return this.caslRules;
  }

  /**
   * 获取权限统计信息
   * @returns {Object} 权限统计
   */
  getPermissionStats() {
    const allPermissions = getAllPermissionCodes();
    const userPermissionCount = this.userPermissions.includes('*')
      ? allPermissions.length
      : this.userPermissions.length;

    return {
      totalPermissions: allPermissions.length,
      userPermissions: userPermissionCount,
      permissionRate: (userPermissionCount / allPermissions.length * 100).toFixed(2) + '%',
      isSuperAdmin: this.userPermissions.includes('*')
    };
  }

  /**
   * 导出用户权限配置
   * @returns {Object} 权限配置
   */
  exportPermissionConfig() {
    return {
      userPermissions: this.userPermissions,
      caslRules: this.caslRules,
      accessibleRoutes: this.getAccessibleRoutes(),
      buttonPermissions: this.getButtonPermissions(),
      stats: this.getPermissionStats(),
      exportTime: new Date().toISOString()
    };
  }
}

/**
 * 全局权限管理器实例
 */
export const globalPermissionManager = new PermissionManager();

/**
 * 权限检查装饰器（用于类方法）
 * @param {string} permissionCode 权限编码
 */
export function requirePermission(permissionCode) {
  return function (target, propertyName, descriptor) {
    const method = descriptor.value;

    descriptor.value = function (...args) {
      if (!globalPermissionManager.hasPermission(permissionCode)) {
        console.warn(`权限不足: 需要 ${permissionCode} 权限`);
        return null;
      }
      return method.apply(this, args);
    };

    return descriptor;
  };
}

/**
 * React Hook - 权限检查
 * @param {string|Array} permissions 权限编码或权限编码数组
 * @returns {boolean|Object} 权限检查结果
 */
export function usePermission(permissions) {
  if (typeof permissions === 'string') {
    return globalPermissionManager.hasPermission(permissions);
  }

  if (Array.isArray(permissions)) {
    return globalPermissionManager.hasPermissions(permissions);
  }

  return false;
}

/**
 * 单个具体码的判定。按钮级控制用这个。
 *
 * **故意不叫 `usePerm`。** 它只是读一次单例，没有任何订阅
 * （没有 useState / useEffect / useSyncExternalStore）。起 `use` 前缀会让人
 * 以为权限变了组件会重渲染——不会。今天够用，只因为 `App.js` 在 routes 就绪前
 * 就喂好了数据、页面之后才挂载；权限真变了要重新登录，那会整页刷新。
 * 哪天需要真的响应式，先给 PermissionManager 加订阅，再改名成 `usePerm`。
 *
 * `code` **必须是具体三段码**（`platform:role:write`），不能传通配——
 * 要求侧写通配等于让声明方自己把门放宽，与后端 `validate()` 同一条规矩。
 *
 * 权限还没加载时返回 `false`（`canAny` 对空集合是 fail-closed）。
 * 所以按钮是"先灰后亮"，不会先亮一下再变灰——反过来才是问题。
 *
 * **一律走这个函数，别在页面里写 `perms.includes('platform:role:write')`**——
 * 持 `platform:role:*` 的人会静默看不见按钮。通配匹配的坑后端踩过，
 * 见 PERMISSION_MODEL 图 4 规则四。
 *
 * @param {string} code 具体三段码
 * @returns {boolean}
 */
export function hasPerm(code) {
  return globalPermissionManager.hasPermission(code);
}

/**
 * 权限验证中间件（用于路由守卫）
 * @param {string} requiredPermission 必需的权限
 * @returns {Function} 中间件函数
 */
export function createPermissionGuard(requiredPermission) {
  return (to, from, next) => {
    if (globalPermissionManager.hasPermission(requiredPermission)) {
      next();
    } else {
      console.warn(`访问被拒绝: 需要 ${requiredPermission} 权限`);
      next('/403'); // 跳转到无权限页面
    }
  };
}

/**
 * 权限工具函数集合
 */
export const PermissionUtils = {
  /**
   * 检查权限并执行回调
   * @param {string} permission 权限编码
   * @param {Function} callback 回调函数
   * @param {Function} fallback 无权限时的回调
   */
  checkAndExecute(permission, callback, fallback = null) {
    if (globalPermissionManager.hasPermission(permission)) {
      return callback();
    } else if (fallback) {
      return fallback();
    }
    return null;
  },

  /**
   * 过滤有权限的项目
   * @param {Array} items 项目数组
   * @param {Function} getPermission 获取权限的函数
   * @returns {Array} 过滤后的数组
   */
  filterByPermission(items, getPermission) {
    return items.filter(item => {
      const permission = getPermission(item);
      return globalPermissionManager.hasPermission(permission);
    });
  },

  /**
   * 根据权限分组项目
   * @param {Array} items 项目数组
   * @param {Function} getPermission 获取权限的函数
   * @returns {Object} 分组结果
   */
  groupByPermission(items, getPermission) {
    return items.reduce((groups, item) => {
      const permission = getPermission(item);
      const hasPermission = globalPermissionManager.hasPermission(permission);
      const key = hasPermission ? 'allowed' : 'denied';

      if (!groups[key]) {
        groups[key] = [];
      }
      groups[key].push(item);

      return groups;
    }, {});
  },

  /**
   * 生成权限报告
   * @returns {Object} 权限报告
   */
  generateReport() {
    const stats = globalPermissionManager.getPermissionStats();
    const accessibleRoutes = globalPermissionManager.getAccessibleRoutes();

    return {
      ...stats,
      accessibleRoutesCount: accessibleRoutes.length,
      buttonPermissionsCount: 0, // 按钮权限已移除
      detailedPermissions: {
        routes: accessibleRoutes.map(r => ({
          path: r.path,
          name: r.name,
          code: r.code
        })),
        buttons: {} // 按钮权限已移除
      }
    };
  }
};

export default PermissionManager;