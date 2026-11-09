/**
 * 授权界面「哪些档位点不了」。
 *
 * 界面置灰只是少让人白填一次，**后端才是判据**。这组断言要钉住的是
 * 两边读的是同一份清单（`@mosaic-base/permission` 的 `isNonDelegatable`），
 * 别出现「界面能点、保存 403」或「界面不让点、其实允许」。
 *
 * 最容易写错的是**已持有的不锁**：规则是「不得*授予*」，留着一个早就在
 * 那儿的码不是授予。锁了的话，非超管连「打开授权界面、不改、直接保存」
 * 都做不到——那条不变量有既有测试守着。
 *
 * `actions` 参数是 `permission-model-gaps` 缺口①落地后才有的：
 * `codesForLevel` 现在按资源实际存在的动作展开码，`lockedLevelsOf` 得知道
 * 展开出几个码才能全部检查——`platform:role` 就是反面教材：只查第一个码
 * （`:read`）永远查不到真正危险的 `:write`，会把这一档误判成可点。
 */
import { lockedLevelsOf } from './PermissionModal';
import { GRANT_LEVELS } from '../../../constants/routes';

// 真实动作集合(取自 platform-permissions 的目录):role 与 content 读写都有,
// permission 只有 write,order 只有 read
const RW = ['read', 'write'];
const WRITE_ONLY = ['write'];
const READ_ONLY = ['read'];

describe('lockedLevelsOf', () => {
  it('超管什么都不锁', () => {
    for (const [r, actions] of [['platform:role', RW], ['platform:permission', WRITE_ONLY], ['platform:order', READ_ONLY]]) {
      expect(lockedLevelsOf(r, actions, [], true).size).toBe(0);
    }
  });

  it('非超管：普通业务资源不锁', () => {
    for (const [r, actions] of [['platform:order', READ_ONLY], ['platform:content', RW], ['marketing-service:marketing', RW]]) {
      expect(lockedLevelsOf(r, actions, [], false).size).toBe(0);
    }
  });

  // platform:role:write 与 platform:permission:write 都在 PRIVILEGED_CAPABILITY_CODES 里。
  // role 的 FULL 展开成 [read, write] 两个码——这条顺带验证"要查全部展开出的码,
  // 不能只看第一个":如果实现退化成只查 codesForLevel(...)[0](即 `:read`),
  // 这条测试会因为查不到 `:write` 而失败
  it('非超管：角色与权限这两个资源的「读写」档被锁', () => {
    expect(lockedLevelsOf('platform:role', RW, [], false).has(GRANT_LEVELS.FULL)).toBe(true);
    expect(lockedLevelsOf('platform:permission', WRITE_ONLY, [], false).has(GRANT_LEVELS.FULL)).toBe(true);
  });

  // 只读那一半不构成提权：能看见角色配了什么，不能改。
  // platform:permission 没有 read 动作,codesForLevel 对它的 READ 本就产生
  //不出任何码——vacuously 不锁,但断言的是同一个用户可见行为("只读点不了锁")
  it('非超管：这两个资源的「只读」档不锁', () => {
    expect(lockedLevelsOf('platform:role', RW, [], false).has(GRANT_LEVELS.READ)).toBe(false);
    expect(lockedLevelsOf('platform:permission', WRITE_ONLY, [], false).has(GRANT_LEVELS.READ)).toBe(false);
  });

  it('已持有的档位不锁——留着不是授予', () => {
    const locked = lockedLevelsOf('platform:role', RW, ['platform:role:read', 'platform:role:write'], false);
    expect(locked.has(GRANT_LEVELS.FULL)).toBe(false);
  });

  // 持有的是迁移前的通配形态时同样不锁——`matches('platform:role:*', 'platform:role:write')`
  // 为真,不能因为字符串不完全一样就把"早就被通配覆盖的码"误判成新授予
  it('已持有迁移前的通配形态时也不锁', () => {
    const locked = lockedLevelsOf('platform:role', RW, ['platform:role:*'], false);
    expect(locked.has(GRANT_LEVELS.FULL)).toBe(false);
  });

  it('持有的是别的资源时照锁', () => {
    const locked = lockedLevelsOf('platform:role', RW, ['platform:order:*'], false);
    expect(locked.has(GRANT_LEVELS.FULL)).toBe(true);
  });

  it('「不给」档永远可选——降权不该被拦', () => {
    for (const held of [[], ['platform:role:read', 'platform:role:write']]) {
      expect(lockedLevelsOf('platform:role', RW, held, false).has(GRANT_LEVELS.NONE)).toBe(false);
    }
  });
});
