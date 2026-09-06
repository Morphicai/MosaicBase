/**
 * 角色权限分配弹窗。
 *
 * 勾的是**接口码**,不是菜单项。以前勾菜单树、保存的是菜单私有码,而后端 `@Perm`
 * 认的是另一套码,两者没有任何关联——于是出现过"管理员持有 ContentManagement,
 * 却进不去分类管理/创建文章/编辑文章"这类缺陷,配置的人还看不出哪里错了。
 *
 * 现在每一行都写明"勾上它能进哪些页面",由菜单的 `requires` 反查得出。
 * 配错了当场就能看见。
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Modal, message, Spin, Alert, Button, Checkbox, Input, Tag, Empty } from 'antd';
import { SafetyOutlined, SearchOutlined } from '@ant-design/icons';
import RoleService from '../../../services/RoleService';
import { getGrantableCodes } from '../../../constants/routes';

const PermissionModal = ({ open, onCancel, onOk, roleInfo }) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checked, setChecked] = useState([]);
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

      // 角色持有、但反查不到任何页面的码也要列出来——否则保存时会被静默丢掉。
      // 它们要么守着无页面的接口(如 PermissionManagement),要么是历史遗留的
      // 孤儿码(如 PartnerDataManagement)。摆出来才能被发现和清理。
      const known = new Set(grantable.map((e) => e.code));
      const orphans = held
        .filter((code) => !known.has(code))
        .map((code) => ({ code, pages: [], dynamic: false, orphan: true }));

      setEntries([...grantable, ...orphans]);
      setChecked(held);
    } catch (error) {
      message.error('加载权限数据失败');
      console.error('加载权限数据失败:', error);
      setEntries([]);
      setChecked([]);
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
        e.code.toLowerCase().includes(kw) ||
        e.pages.some((p) => p.toLowerCase().includes(kw)),
    );
  }, [entries, keyword]);

  const toggle = (code) =>
    setChecked((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));

  const toggleAll = () => {
    const codes = visible.map((e) => e.code);
    const allOn = codes.every((c) => checked.includes(c));
    setChecked((prev) =>
      allOn ? prev.filter((c) => !codes.includes(c)) : [...new Set([...prev, ...codes])],
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const result = await RoleService.updateRoleMenus(roleInfo.id, checked);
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
      width={720}
      styles={{ body: { maxHeight: '60vh', overflowY: 'auto' } }}
    >
      {loading ? (
        <div style={{ textAlign: 'center', padding: '40px' }}>
          <Spin size="large" tip="加载权限数据中..." />
        </div>
      ) : (
        <div>
          <Alert
            message="勾的是接口权限码，不是菜单项"
            description="每条下面写明勾上它能进哪些页面。页面的可见性由它依赖的接口码决定——给了码，对应页面自然出现。"
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
          />

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="搜权限码或页面名"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              style={{ flex: 1 }}
            />
            <Button type="link" onClick={toggleAll} style={{ padding: 0 }}>
              全选/取消（当前筛选）
            </Button>
            <span style={{ opacity: 0.65, whiteSpace: 'nowrap' }}>已选 {checked.length}</span>
          </div>

          {visible.length === 0 ? (
            <Empty description="没有匹配的权限码" />
          ) : (
            <div style={{ border: '1px solid #d9d9d9', borderRadius: 6 }}>
              {visible.map((entry, i) => (
                <div
                  key={entry.code}
                  style={{
                    padding: '10px 12px',
                    borderTop: i === 0 ? 'none' : '1px solid #f0f0f0',
                  }}
                >
                  <Checkbox
                    checked={checked.includes(entry.code)}
                    onChange={() => toggle(entry.code)}
                  >
                    <span style={{ fontFamily: 'monospace' }}>{entry.code}</span>
                    {entry.dynamic && <Tag color="blue" style={{ marginLeft: 8 }}>子应用</Tag>}
                    {entry.orphan && <Tag color="orange" style={{ marginLeft: 8 }}>未对应任何页面</Tag>}
                  </Checkbox>
                  <div style={{ marginLeft: 24, marginTop: 2, fontSize: 12, opacity: 0.65 }}>
                    {entry.pages.length > 0
                      ? `可进入：${entry.pages.join('、')}`
                      : entry.orphan
                        ? '反查不到页面。可能守着无页面的接口，也可能是历史遗留，确认后可取消勾选'
                        : '仅接口权限，不解锁页面'}
                  </div>
                </div>
              ))}
            </div>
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
