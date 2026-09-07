/**
 * 按钮级权限判定。
 *
 * 界面藏不藏按钮**不是安全边界**——`routes.js` 编译进 bundle，权限码本来就是
 * 公开的，真正的门在后端 `@Perm`。这组断言要钉住的只有两件事：
 *
 * 1. **通配要能匹配**。用户手上拿的多半是 `platform:permission:*` 而不是
 *    `...:write`，写成 `perms.includes(code)` 的话这些人会静默看不见按钮，
 *    而按钮消失是没有报错的——只会变成一张"功能坏了"的工单
 * 2. **空集合必须判否**。权限还没加载时按钮先藏后现；反过来（先亮再消失）
 *    等于让人白点一次，还会看见一个必然 403 的响应
 */
import { renderHook } from '@testing-library/react';
import { usePerm, globalPermissionManager } from './PermissionManager';

const withPerms = (perms, code) => {
  globalPermissionManager.setUserPermissions(perms);
  return renderHook(() => usePerm(code)).result.current;
};

afterEach(() => globalPermissionManager.setUserPermissions([]));

describe('usePerm', () => {
  it('持有具体码 → true', () => {
    expect(withPerms(['platform:permission:write'], 'platform:permission:write')).toBe(true);
  });

  // 这条是整组测试存在的理由。实例里 42 条授权全是资源级 `ns:res:*`,
  // 没有一条是具体三段码——写 includes 的话线上没人看得见按钮
  it('持有资源级通配 → true', () => {
    expect(withPerms(['platform:permission:*'], 'platform:permission:write')).toBe(true);
  });

  it('持有命名空间通配 / 全局通配 → true', () => {
    expect(withPerms(['platform:*'], 'platform:role:write')).toBe(true);
    expect(withPerms(['*'], 'platform:role:write')).toBe(true);
  });

  it('持有别的资源 → false', () => {
    expect(withPerms(['platform:order:*'], 'platform:role:write')).toBe(false);
  });

  // 拆码的意义就在这:权限管理员配得了权限,但增删角色不行
  it('permission:* 不含 role:write（层 2 拆码的意义）', () => {
    expect(withPerms(['platform:permission:*'], 'platform:permission:write')).toBe(true);
    expect(withPerms(['platform:permission:*'], 'platform:role:write')).toBe(false);
  });

  it('只读不含写', () => {
    expect(withPerms(['platform:role:read'], 'platform:role:write')).toBe(false);
  });

  it('空集合 → false（fail-closed，权限未加载时按钮先藏后现）', () => {
    expect(withPerms([], 'platform:role:write')).toBe(false);
  });

  it('未调 setUserPermissions 也不炸，判否', () => {
    expect(renderHook(() => usePerm('platform:role:write')).result.current).toBe(false);
  });
});
