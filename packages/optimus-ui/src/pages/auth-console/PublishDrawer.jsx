import { useEffect, useState } from 'react';
import { Alert, Drawer, Form, Input, InputNumber, Select, Space, Typography, message } from 'antd';
import PermButton from '../../shared/components/PermButton';
import { authConsoleApi } from '../../apis/auth';
import { methodLabel, reasonText } from './source-model';
import useAuthTrial, { requireSuccess } from './useAuthTrial';

const { Text } = Typography;
export default function PublishDrawer({ connection, summary, sourceName, realmKey, onClose, onSaved, onPublished }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const selectedRealm = Form.useWatch('realmKey', form);
  const displayName = Form.useWatch('displayName', form);
  const trial = useAuthTrial(onSaved);
  useEffect(() => {
    if (connection) form.setFieldsValue({ realmKey: realmKey || summary.realms[0]?.realmKey });
  }, [connection?.connectionKey, realmKey, form]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!connection || !selectedRealm) return;
    const realm = summary.realms.find(item => item.realmKey === selectedRealm);
    const binding = summary.bindings.find(item => String(item.realmId) === String(realm?.realmId) && String(item.connectionId) === String(connection.connectionId));
    form.setFieldsValue({ displayName: binding?.bindingConfig?.displayName || methodLabel(connection) + (connection.methodKind !== 'password' && sourceName ? ' · ' + sourceName : ''), displayOrder: binding?.displayOrder || 0 });
  }, [connection?.connectionKey, selectedRealm, form]); // eslint-disable-line react-hooks/exhaustive-deps
  const publish = async () => {
    try {
      const values = await form.validateFields(); setBusy(true);
      const realm = summary.realms.find(item => item.realmKey === values.realmKey);
      const binding = summary.bindings.find(item => String(item.realmId) === String(realm.realmId) && String(item.connectionId) === String(connection.connectionId));
      const config = { enabled: true, displayOrder: values.displayOrder, bindingConfig: { displayName: values.displayName } };
      requireSuccess(binding ? await authConsoleApi.updateBinding(values.realmKey, connection.connectionKey, config) :
        await authConsoleApi.bindConnection(values.realmKey, { connectionId: String(connection.connectionId), ...config }));
      message.success('登录方式已发布'); await onSaved(); onPublished?.(values.realmKey); onClose();
    } catch (error) { if (!error.errorFields) message.error(error.message); }
    finally { setBusy(false); }
  };
  const ready = connection?.enabled && connection?.check?.configuration === 'passed';
  return <Drawer title="发布到项目" open={!!connection} onClose={onClose} width="min(520px, 100vw)" destroyOnClose
    footer={<Space><PermButton code="platform:auth:write" what="发布登录方式" type="primary" loading={busy} disabled={!ready} onClick={publish}>发布</PermButton><Text type="secondary">发布后，此项目会展示该登录方式。</Text></Space>}>
    <Form form={form} layout="vertical">
      <Text type="secondary">复用 {sourceName || '已配置来源'} 的 {connection ? methodLabel(connection) : ''}，无需再次填写凭据。</Text>
      <Form.Item name="realmKey" label="目标项目" rules={[{ required: true }]} style={{ marginTop: 24 }}><Select options={summary.realms.map(item => ({ value: item.realmKey, label: item.name }))} /></Form.Item>
      <Form.Item name="displayName" label="前台按钮名称" rules={[{ required: true, max: 100 }]}><Input /></Form.Item>
      <Form.Item name="displayOrder" label="展示顺序" extra="数字越小越靠前。多条 Google 可同时发布，不会合并为一个按钮。" rules={[{ required: true }]}><InputNumber min={0} max={1000} /></Form.Item>
      <div className="auth-login-preview"><Text type="secondary">按钮预览</Text><div><span className="auth-preview-button">{displayName || '登录方式'}</span></div></div>
      {ready && connection?.check?.signIn === 'pending' && <Alert style={{ marginTop: 24 }} type="info" showIcon message="尚未完成试登录"
        description="发布不会强制执行试登录；正式用户登录时仍会执行完整的供应商验证。建议开发者在发布前自行验证回调和供应商配置。" />}
      {!ready && <Alert style={{ marginTop: 24 }} type="warning" showIcon message="此登录方式暂不能发布"
        description={<Space direction="vertical"><Text>{reasonText(connection?.check?.reasonCode)}</Text>
          <PermButton code="platform:auth:write" what="验证登录方式" disabled={!connection?.enabled} loading={trial.pending === connection?.connectionKey} onClick={() => trial.begin(connection, selectedRealm)}>使用此项目试登录</PermButton></Space>} />}
    </Form>
  </Drawer>;
}
