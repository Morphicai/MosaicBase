/**
 * 授权界面「哪些档位点不了」。
 *
 * 界面置灰只是少让人白填一次，**后端才是判据**。这组断言要钉住的是
 * 两边读的是同一份清单（`@optimus/permission` 的 `isNonDelegatable`），
 * 别出现「界面能点、保存 403」或「界面不让点、其实允许」。
 *
 * 最容易写错的是**已持有的不锁**：规则是「不得*授予*」，留着一个早就在
 * 那儿的码不是授予。锁了的话，非超管连「打开授权界面、不改、直接保存」
 * 都做不到——那条不变量有既有测试守着。
 */
import { lockedLevelsOf } from './PermissionModal';
import { GRANT_LEVELS } from '../../../constants/routes';

describe('lockedLevelsOf', () => {
  it('超管什么都不锁', () => {
    for (const r of ['platform:role', 'platform:permission', 'platform:order']) {
      expect(lockedLevelsOf(r, [], true).size).toBe(0);
    }
  });

  it('非超管：普通业务资源不锁', () => {
    for (const r of ['platform:order', 'platform:content', 'partner-service:partner']) {
      expect(lockedLevelsOf(r, [], false).size).toBe(0);
    }
  });

  // platform:role:* 与 platform:permission:* 都能覆盖对应的 write 能力
  it('非超管：角色与权限这两个资源的「读写」档被锁', () => {
    for (const r of ['platform:role', 'platform:permission']) {
      expect(lockedLevelsOf(r, [], false).has(GRANT_LEVELS.FULL)).toBe(true);
    }
  });

  // 只读那一半不构成提权：能看见角色配了什么，不能改
  it('非超管：这两个资源的「只读」档不锁', () => {
    for (const r of ['platform:role', 'platform:permission']) {
      expect(lockedLevelsOf(r, [], false).has(GRANT_LEVELS.READ)).toBe(false);
    }
  });

  it('已持有的档位不锁——留着不是授予', () => {
    const locked = lockedLevelsOf('platform:role', ['platform:role:*'], false);
    expect(locked.has(GRANT_LEVELS.FULL)).toBe(false);
  });

  it('持有的是别的资源时照锁', () => {
    const locked = lockedLevelsOf('platform:role', ['platform:order:*'], false);
    expect(locked.has(GRANT_LEVELS.FULL)).toBe(true);
  });

  it('「不给」档永远可选——降权不该被拦', () => {
    for (const held of [[], ['platform:role:*']]) {
      expect(lockedLevelsOf('platform:role', held, false).has(GRANT_LEVELS.NONE)).toBe(false);
    }
  });
});
