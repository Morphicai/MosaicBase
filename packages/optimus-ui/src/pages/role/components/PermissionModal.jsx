/**
 * 角色权限分配弹窗。
 *
 * 授的是**接口权限**,不是菜单项。以前勾菜单树、保存的是菜单私有码,而后端 `@Perm`
 * 认的是另一套码,两者没有任何关联——于是出现过"管理员持有 ContentManagement,
 * 却进不去分类管理/创建文章/编辑文章"这类缺陷,配置的人还看不出哪里错了。
 *
 * 三段码之后单位是**资源**,一个资源三档:不给 / 只读 / 读写。
 * 不按码平铺是有原因的:页面的 `requires` 里只会出现 `:read`,平铺就只能授只读;
 * 而角色实际持有的是 `platform:content:*`,那些码在平铺清单里一个都找不到,
 * 会被整片标成"孤儿",配置的人照提示取消勾选就把写权限删光了。
 *
 * 每一行仍写明"授权后能进哪些页面",由菜单的 `requires` 反查得出,配错了当场能看见。
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Modal, message, Spin, Alert, Button, Input, Tag, Empty, Radio } from 'antd';
import { SafetyOutlined, SearchOutlined } from '@ant-design/icons';
import { isNonDelegatable, matches } from '@mosaic-base/permission';
import RoleService from '../../../services/RoleService';
import { initUserProfile } from '../../../shared/hooks/useAuth';
import {
  getGrantableCodes,
  GRANT_LEVELS,
  grantLevelOf,
  codesForLevel,
} from '../../../constants/routes';

const LEVEL_OPTIONS = [
  { label: '不给', value: GRANT_LEVELS.NONE },
  { label: '只读', value: GRANT_LEVELS.READ },
  { label: '读写', value: GRANT_LEVELS.FULL },
];

/** 同时覆盖这两个能力 = 能造高权角色再把自己加进去，等价超管 */
const SUPER_EQUIVALENT = ['platform:permission:write', 'platform:role:write'];

/**
 * 哪些档位这个操作者点不了。
 *
 * 界面置灰只是少让人白填一次——**后端才是判据**。这里与
 * `@mosaic-base/permission` 读同一份清单，就是为了别出现「界面看着能点、
 * 保存时 403」或反过来的情况。
 *
 * 已持有的码不锁：规则是「不得**授予**」，留着一个早就在那儿的码不是授予。
 * 锁了的话，非超管连「打开不改直接保存」都做不到。
 *
 * **用 `matches` 判"已持有"，不能用精确字符串比对。** `codesForLevel` 的
 * FULL 现在可能展开成多个具体动作码（如 `read` + `write`），而某个角色可能
 * 还持有迁移前的通配形态 `ns:res:*`——`matches('ns:res:*', 'ns:res:write')`
 * 为真，但 `held.includes('ns:res:write')` 为假。用精确比对会把"早就被通配
 * 覆盖的码"误判成"新授予"，让本该解锁的档位继续锁着。
 *
 * **要检查 FULL 展开出的每一个码，不能只看第一个。** 旧实现里 FULL 永远只有
 * 一个码（`ns:res:*`），取 `[0]` 没问题；现在 FULL 可能是 `[read, write]`
 * 两个码，只查第一个会漏掉——`platform:role` 正是这样的资源：只查
 * `platform:role:read` 永远查不到真正危险的 `platform:role:write`，
 * 会让这一档被错误解锁。
 */
export const lockedLevelsOf = (resource, actions, held, isSuperAdmin) => {
  if (isSuperAdmin) return new Set();
  const locked = new Set();
  for (const level of [GRANT_LEVELS.READ, GRANT_LEVELS.FULL]) {
    const codes = codesForLevel(resource, level, actions);
    const newlyGranted = codes.filter((code) => !held.some((h) => matches(h, code)));
    if (newlyGranted.some((code) => isNonDelegatable(code))) locked.add(level);
  }
  return locked;
};

const PermissionModal = ({ open, onCancel, onOk, roleInfo }) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  /** resource → GRANT_LEVELS */
  const [levels, setLevels] = useState({});
  /** 认不出资源归属的已持有码,原样带走 */
  const [extraCodes, setExtraCodes] = useState([]);
  const [entries, setEntries] = useState([]);
  const [keyword, setKeyword] = useState('');
  /** 打开时该角色已持有的码。判「哪些档位锁不锁」要用它——已持有的不算新授予 */
  const [heldCodes, setHeldCodes] = useState([]);

  const isSuperAdmin = useMemo(() => Number(initUserProfile()?.type) === 0, []);

  const load = useCallback(async () => {
    if (!roleInfo?.id) return;

    setLoading(true);
    try {
      const [grantable, result] = await Promise.all([
        getGrantableCodes(),
        RoleService.getRoleMenus(roleInfo.id),
      ]);

      const held = result.success ? result.data || [] : [];
      if (!result.success) message.error('获取角色权限失败');

      const nextLevels = {};
      for (const e of grantable) nextLevels[e.resource] = grantLevelOf(held, e.resource);

      // 角色持有、但不属于清单里任何资源的码要原样保留——否则保存时会被静默丢掉。
      // 它们要么守着无页面的接口(如 platform:permission:*),要么是历史遗留。
      // 摆出来才能被发现和清理,但**默认不动它们**。
      const known = new Set(grantable.map((e) => e.resource));
      const orphans = held.filter((code) => {
        const parts = String(code).split(':');
        return !known.has(parts.length >= 2 ? `${parts[0]}:${parts[1]}` : code);
      });

      setEntries(grantable);
      setLevels(nextLevels);
      setExtraCodes(orphans);
      setHeldCodes(held);
    } catch (error) {
      message.error('加载权限数据失败');
      console.error('加载权限数据失败:', error);
      setEntries([]);
      setLevels({});
      setExtraCodes([]);
    } finally {
      setLoading(false);
    }
  }, [roleInfo?.id]);

  useEffect(() => {
    if (open && roleInfo) load();
  }, [open, roleInfo, load]);

  const visible = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return entries;
    return entries.filter(
      (e) =>
        e.resource.toLowerCase().includes(kw) ||
        e.pages.some((p) => p.toLowerCase().includes(kw)),
    );
  }, [entries, keyword]);

  const setLevel = (resource, level) => setLevels((prev) => ({ ...prev, [resource]: level }));

  /** resource → 该操作者点不了的档位集合 */
  const locked = useMemo(() => {
    const m = {};
    for (const e of entries) m[e.resource] = lockedLevelsOf(e.resource, e.actions, heldCodes, isSuperAdmin);
    return m;
  }, [entries, heldCodes, isSuperAdmin]);

  /** 批量把当前筛选结果设成同一档。锁住的档位跳过——别让「全给读写」制造一个必然 403 的提交 */
  const setAllVisible = (level) =>
    setLevels((prev) => {
      const next = { ...prev };
      for (const e of visible) {
        if (locked[e.resource]?.has(level)) continue;
        next[e.resource] = level;
      }
      return next;
    });

  const grantedCount = useMemo(
    () => entries.filter((e) => (levels[e.resource] || GRANT_LEVELS.NONE) !== GRANT_LEVELS.NONE).length,
    [entries, levels],
  );

  /** 当前这套选择最终会写下去的码 */
  const resultCodes = useMemo(
    () => [
      ...entries.flatMap((e) => codesForLevel(e.resource, levels[e.resource] || GRANT_LEVELS.NONE, e.actions)),
      ...extraCodes,
    ],
    [entries, levels, extraCodes],
  );

  const hasLocked = useMemo(
    () => Object.values(locked).some((s) => s.size > 0),
    [locked],
  );

  /**
   * 「配权限」+「改角色」两种写能力凑齐 = 可以造一个高权角色再把自己加进去。
   * 非超管配不出这种组合（那两个码本身就被锁了），所以这条只会对超管出现——
   * 也正是他该看见的：他是唯一能做这个决定的人。
   */
  const superEquivalent = useMemo(
    () => SUPER_EQUIVALENT.every((cap) => resultCodes.some((c) => matches(c, cap))),
    [resultCodes],
  );

  const handleSave = async () => {
    const codes = resultCodes;
    setSaving(true);
    try {
      const result = await RoleService.updateRoleMenus(roleInfo.id, codes);
      if (result.success) {
        message.success('权限更新成功');
        onOk && onOk();
      } else {
        message.error(result.message || '权限更新失败');
      }
    } catch (error) {
      message.error('权限更新失败');
      console.error('权限更新失败:', error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={
        <div>
          <SafetyOutlined style={{ marginRight: 8 }} />
          权限分配 - {roleInfo?.name}
        </div>
      }
      open={open}
      onCancel={onCancel}
      onOk={handleSave}
      confirmLoading={saving}
      width={760}
      styles={{ body: { maxHeight: '60vh', overflowY: 'auto' } }}
    >
      {loading ? (
        <div style={{ textAlign: 'center', padding: '40px' }}>
          <Spin size="large" tip="加载权限数据中..." />
        </div>
      ) : (
        <div>
          <Alert
            message="按「资源」授权，每项三档"
            description="只读＝能进页面、能看列表和详情，但保存和删除会被拒；读写＝这一类东西都能改。每条下面写明授权后能进哪些页面。"
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
          />

          {hasLocked && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              message="有几档点不了"
              description="那些档位会把「配权限」或「改角色」的能力本身发出去，或者一次覆盖整个命名空间——两者都能让拿到的人反过来给自己提权。只有超级管理员能授予。该角色原本就持有的不受影响。"
            />
          )}

          {superEquivalent && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              message="这套权限等价于超级管理员"
              description="同时拥有「配权限」和「改角色」两种写权限的人，可以自己造一个高权角色再把自己加进去。确认这是你要的授权。"
            />
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="搜资源名或页面名"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              style={{ flex: 1 }}
            />
            <Button type="link" onClick={() => setAllVisible(GRANT_LEVELS.FULL)} style={{ padding: 0 }}>
              全给读写
            </Button>
            <Button type="link" onClick={() => setAllVisible(GRANT_LEVELS.NONE)} style={{ padding: 0 }}>
              全不给
            </Button>
            <span style={{ opacity: 0.65, whiteSpace: 'nowrap' }}>已授权 {grantedCount}</span>
          </div>

          {visible.length === 0 ? (
            <Empty description="没有匹配的资源" />
          ) : (
            <div style={{ border: '1px solid #d9d9d9', borderRadius: 6 }}>
              {visible.map((entry, i) => (
                <div
                  key={entry.resource}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 16,
                    padding: '10px 12px',
                    borderTop: i === 0 ? 'none' : '1px solid #f0f0f0',
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontFamily: 'monospace' }}>{entry.resource}</span>
                    {entry.dynamic && <Tag color="blue" style={{ marginLeft: 8 }}>子应用</Tag>}
                    <div style={{ marginTop: 2, fontSize: 12, opacity: 0.65 }}>
                      {/* purpose 来自后端目录(平台目录 + 各子应用 manifest),每条都有——
                          它解释"这个资源是什么";pages 是前端反查出的"能进哪些页面",
                          两者独立,都在就都显示。没有页面的资源(如 platform:permission、
                          marketing-service:cache)以前只能靠没有页面时退回一句手写说明,
                          现在这句说明本身就来自目录,不再需要单独兜底 */}
                      {entry.purpose || (entry.pages.length === 0 ? '仅接口权限，不解锁页面' : null)}
                      {entry.pages.length > 0 && (
                        <>{entry.purpose ? ' · ' : ''}可进入：{entry.pages.join('、')}</>
                      )}
                    </div>
                  </div>
                  <Radio.Group
                    size="small"
                    optionType="button"
                    options={LEVEL_OPTIONS.map((o) => ({
                      ...o,
                      disabled: locked[entry.resource]?.has(o.value),
                    }))}
                    value={levels[entry.resource] || GRANT_LEVELS.NONE}
                    onChange={(e) => setLevel(entry.resource, e.target.value)}
                  />
                </div>
              ))}
            </div>
          )}

          {extraCodes.length > 0 && (
            <Alert
              type="warning"
              showIcon
              style={{ marginTop: 12 }}
              message={`另有 ${extraCodes.length} 个码不属于上面任何资源，将原样保留`}
              description={
                <>
                  <div style={{ fontFamily: 'monospace', fontSize: 12, marginBottom: 4 }}>
                    {extraCodes.join('、')}
                  </div>
                  它们可能守着没有界面的接口，也可能是历史遗留。保存不会动它们；要清理请先找工程师确认。
                </>
              }
            />
          )}

          <div style={{ marginTop: 16, opacity: 0.65, fontSize: 12 }}>
            <p>提示：权限修改后，拥有该角色的用户需要重新登录才能生效</p>
          </div>
        </div>
      )}
    </Modal>
  );
};

export default PermissionModal;
