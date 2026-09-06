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
import RoleService from '../../../services/RoleService';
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

const PermissionModal = ({ open, onCancel, onOk, roleInfo }) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  /** resource → GRANT_LEVELS */
  const [levels, setLevels] = useState({});
  /** 认不出资源归属的已持有码,原样带走 */
  const [extraCodes, setExtraCodes] = useState([]);
  const [entries, setEntries] = useState([]);
  const [keyword, setKeyword] = useState('');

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

  /** 批量把当前筛选结果设成同一档 */
  const setAllVisible = (level) =>
    setLevels((prev) => {
      const next = { ...prev };
      for (const e of visible) next[e.resource] = level;
      return next;
    });

  const grantedCount = useMemo(
    () => entries.filter((e) => (levels[e.resource] || GRANT_LEVELS.NONE) !== GRANT_LEVELS.NONE).length,
    [entries, levels],
  );

  const handleSave = async () => {
    const codes = [
      ...entries.flatMap((e) => codesForLevel(e.resource, levels[e.resource] || GRANT_LEVELS.NONE)),
      ...extraCodes,
    ];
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
                      {entry.pages.length > 0
                        ? `可进入：${entry.pages.join('、')}`
                        : '仅接口权限，不解锁页面'}
                    </div>
                  </div>
                  <Radio.Group
                    size="small"
                    optionType="button"
                    options={LEVEL_OPTIONS}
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
