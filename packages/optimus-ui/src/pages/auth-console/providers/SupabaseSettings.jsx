import { useEffect } from 'react';
import { Alert, Button, Descriptions, Form, Input, List, Space, Switch, Typography } from 'antd';

const { Title, Paragraph, Text } = Typography;
export default function SupabaseSettings({ integration, view, onSubmit, busy, resetVersion, onDirtyChange }) {
  const [form] = Form.useForm();
  useEffect(() => {
    form.setFieldsValue({ enabled: view.values.googleEnabled, clientId: view.values.googleClientId, secret: '' });
  }, [form, view.revision, resetVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const unavailable = operation => view.operations.find(op => op.key === operation)?.availability === 'denied';
  const configure = async () => {
    try {
      const values = await form.validateFields();
      const input = { enabled: values.enabled, ...(values.clientId?.trim() ? { clientId: values.clientId.trim() } : {}), ...(values.secret ? { secret: values.secret } : {}) };
      await onSubmit('google.configure', input);
    } catch { /* Form and container show validation failures. */ }
  };
  const callback = integration.publicConfig?.redirectUri;
  const callbackPresent = view.values.redirects.includes(callback);
  return <div className="auth-provider-settings">
    <section>
      <Title level={4}>运行凭据</Title>
      <Paragraph>{view.values.runtimeCredentialConfigured ? 'Publishable Key 已保存，登录方式共用此凭据。' : '平台会读取现有 Publishable Key；项目没有时，使用 Secrets Write 自动创建并保存。'}</Paragraph>
      {!view.values.runtimeCredentialConfigured && <Button type="primary" disabled={busy || unavailable('runtime.prepare')} onClick={() => onSubmit('runtime.prepare', {})} data-testid="runtime-prepare">自动准备运行凭据</Button>}
    </section>
    <section>
      <Title level={4}>Google</Title>
      <Paragraph type="secondary">在当前 Supabase 项目配置 Google 登录。保存后仍需试登录，才能发布到项目。</Paragraph>
      <Form form={form} layout="vertical" onValuesChange={() => onDirtyChange(true)} style={{ maxWidth: 640 }} disabled={busy || unavailable('google.configure')}>
        <Form.Item name="enabled" label="上游 Google 登录" valuePropName="checked"><Switch checkedChildren="开启" unCheckedChildren="关闭" /></Form.Item>
        <Form.Item name="clientId" label="Google Client ID" extra="来自 Google OAuth Web 应用；多个 Client ID 用逗号分隔。"><Input autoComplete="off" /></Form.Item>
        <Form.Item name="secret" label="替换 Google Client Secret" extra={view.values.googleSecretConfigured ? '已有 Secret 已配置。留空保留，填写新值才会替换。' : '尚未配置 Secret。开启 Google 前需要补齐。'}><Input.Password autoComplete="new-password" visibilityToggle={false} /></Form.Item>
        <Button type="primary" onClick={configure} disabled={busy || unavailable('google.configure')} data-testid="google-settings-preview">预览修改</Button>
      </Form>
      <Paragraph type="secondary" style={{ marginTop: 16 }}>Google 应用的允许回调应指向 Supabase：</Paragraph>
      <Text copyable>{integration.publicConfig?.projectUrl + '/auth/v1/callback'}</Text>
    </section>
    <section>
      <Title level={4}>平台登录回调</Title>
      <Descriptions column={1} size="small"><Descriptions.Item label="固定业务回调"><Text copyable>{callback}</Text></Descriptions.Item>
        <Descriptions.Item label="允许状态">{callbackPresent ? '已在 Supabase 允许列表中' : '尚未加入允许列表'}</Descriptions.Item></Descriptions>
      <List size="small" dataSource={view.values.redirects} renderItem={value => <List.Item><Text>{value}</Text></List.Item>} locale={{ emptyText: '当前没有允许的回调地址' }} />
      <Space style={{ marginTop: 12 }}><Button onClick={() => onSubmit('redirects.ensure-platform-callback', {})} disabled={busy || callbackPresent || unavailable('redirects.ensure-platform-callback')} data-testid="callback-settings-preview">补齐平台回调</Button></Space>
    </section>
    <Alert type="info" showIcon message="其他认证方式在供应商后台配置" description="目前直接管理 Google。GitHub、Microsoft、Apple、邮箱等可前往 Supabase 后台配置，返回后同步状态；平台未部署的登录方式仍不能发布。" />
  </div>;
}
