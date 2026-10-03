import { useEffect, useState } from 'react';
import { Alert, Drawer, Form, Input, InputNumber, Select, Space, Typography, message } from 'antd';
import PermButton from '../../shared/components/PermButton';
import { authConsoleApi } from '../../apis/auth';
import { methodLabel, reasonText } from './source-model';
import { requireSuccess } from './auth-result';

const { Text } = Typography;
export default function PublishDrawer({ connection, summary, sourceName, realmKey, onClose, onSaved, onPublished }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const selectedRealm = Form.useWatch('realmKey', form);
  const displayName = Form.useWatch('displayName', form);
  const displayOrder = Form.useWatch('displayOrder', form);
  const realm = summary.realms.find(item => item.realmKey === selectedRealm);
  const binding = summary.bindings.find(item => String(item.realmId) === String(realm?.realmId) && String(item.connectionId) === String(connection?.connectionId));
  const published = binding?.enabled === true;
  const hasPublications = summary.bindings.some(item => item.enabled && String(item.connectionId) === String(connection?.connectionId));
  useEffect(() => {
    const existing = summary.bindings.find(item => item.enabled && String(item.connectionId) === String(connection?.connectionId));
    const existingRealm = summary.realms.find(item => String(item.realmId) === String(existing?.realmId));
    if (connection) form.setFieldsValue({ realmKey: realmKey || existingRealm?.realmKey || summary.realms[0]?.realmKey });
  }, [connection?.connectionKey, realmKey, form]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!connection || !selectedRealm) return;
    const realm = summary.realms.find(item => item.realmKey === selectedRealm);
    const binding = summary.bindings.find(item => String(item.realmId) === String(realm?.realmId) && String(item.connectionId) === String(connection.connectionId));
    form.setFieldsValue({ displayName: binding?.bindingConfig?.displayName || methodLabel(connection) + (connection.methodKind !== 'password' && sourceName ? ' · ' + sourceName : ''), displayOrder: binding?.displayOrder ?? 0 });
  }, [connection?.connectionKey, selectedRealm, form]); // eslint-disable-line react-hooks/exhaustive-deps
  const publish = async () => {
    try {
      const values = await form.validateFields(); setBusy(true);
      const realm = summary.realms.find(item => item.realmKey === values.realmKey);
      const binding = summary.bindings.find(item => String(item.realmId) === String(realm.realmId) && String(item.connectionId) === String(connection.connectionId));
      const config = { ...(binding?.enabled ? {} : { enabled: true }), displayOrder: values.displayOrder, bindingConfig: { displayName: values.displayName } };
      requireSuccess(binding ? await authConsoleApi.updateBinding(values.realmKey, connection.connectionKey, config) :
        await authConsoleApi.bindConnection(values.realmKey, { connectionId: String(connection.connectionId), ...config }));
      message.success(binding?.enabled ? '项目展示已保存' : '登录方式已发布'); await onSaved(); onPublished?.(values.realmKey); onClose();
    } catch (error) { if (!error.errorFields) message.error(error.message); }
    finally { setBusy(false); }
  };
  const unpublish = async () => {
    setBusy(true);
    try {
      requireSuccess(await authConsoleApi.updateBinding(selectedRealm, connection.connectionKey, { enabled: false, sessionAction: 'pause' }));
      await onSaved(); onClose(); message.success('已取消此项目发布，已有会话保留');
    } catch (error) { message.error(error.message); }
    finally { setBusy(false); }
  };
  const ready = connection?.enabled && connection?.check?.configuration === 'passed';
  const unchanged = published && displayName === binding.bindingConfig?.displayName && displayOrder === binding.displayOrder;
  return <Drawer title={hasPublications ? '管理项目发布' : '发布到项目'} open={!!connection} onClose={onClose} width="min(520px, 100vw)" destroyOnClose
    footer={<Space wrap><PermButton code="platform:auth:write" what="保存项目发布" type="primary" loading={busy} disabled={busy || (published ? unchanged : !ready)} onClick={publish}>{published ? '保存展示' : '发布'}</PermButton>
      {published && <PermButton code="platform:auth:write" what="取消项目发布" disabled={busy} onClick={unpublish}>取消此项目发布</PermButton>}</Space>}>
    <Form form={form} layout="vertical">
      <Text type="secondary">复用 {sourceName || '已配置来源'} 的 {connection ? methodLabel(connection) : ''}，无需再次填写凭据。</Text>
      <Form.Item name="realmKey" label="目标项目" rules={[{ required: true }]} style={{ marginTop: 24 }}><Select options={summary.realms.map(item => ({ value: item.realmKey, label: item.name }))} /></Form.Item>
      <Alert showIcon type={published ? 'success' : 'info'} message={published ? '此项目已发布' : '此项目未发布'}
        description={published ? '修改名称或顺序后保存；取消发布只影响此项目，保留已有会话。' : '发布后，此项目的 API / SDK 会暴露该登录方式。'} style={{ marginBottom: 20 }} />
      <Form.Item name="displayName" label="前台按钮名称" rules={[{ required: true, max: 100 }]}><Input /></Form.Item>
      <Form.Item name="displayOrder" label="展示顺序" extra="数字越小越靠前。多条同类登录方式可同时发布，不会合并为一个按钮。" rules={[{ required: true }]}><InputNumber min={0} max={1000} /></Form.Item>
      <div className="auth-login-preview"><Text type="secondary">按钮预览</Text><div><span className="auth-preview-button">{displayName || '登录方式'}</span></div></div>
      {!ready && <Alert style={{ marginTop: 24 }} type="warning" showIcon message="此登录方式暂不能发布"
        description={reasonText(connection?.check?.reasonCode)} />}
    </Form>
  </Drawer>;
}
