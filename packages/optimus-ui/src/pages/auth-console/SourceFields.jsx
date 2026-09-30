import { Alert, Collapse, Form, Input, InputNumber, Select, Switch, Typography } from 'antd';

const { Text } = Typography;
export default function SourceFields({ manifest, editing, hasCredential }) {
  const fields = manifest?.sourcePublicFields || [];
  const field = (definition, group, secret = false) => <Form.Item key={definition.key} name={[group, definition.key]} label={definition.label}
    valuePropName={definition.type === 'boolean' ? 'checked' : 'value'}
    extra={secret && editing ? '留空保留已保存的凭据；填写新值会轮换。' : definition.help}
    rules={[
      ...(definition.required && !definition.disabled && !(secret && hasCredential) && group !== 'managementCredential' ? [{ required: true, message: '请填写' + definition.label }] : []),
      ...(definition.type === 'url' ? [{ type: 'url', message: '请填写完整地址，包含 https:// 或本地 http://' }] : []),
    ]}>
    {definition.type === 'boolean' ? <Switch disabled={definition.disabled} /> :
      definition.type === 'number' ? <InputNumber style={{ width: '100%' }} /> :
      definition.type === 'select' ? <Select options={definition.options || []} /> :
      definition.type === 'secret' ? <Input.Password autoComplete="new-password" placeholder={editing ? '已保存的凭据不会回显' : '只用于本次保存'} /> :
      <Input readOnly={definition.readOnly} disabled={definition.disabled} placeholder={definition.placeholder} />}
  </Form.Item>;
  return <>
    {fields.filter(item => !item.advanced).map(item => field(item, 'values'))}
    {(manifest?.runtimeSecretFields || []).map(item => field(item, 'values', true))}
    {fields.some(item => item.key === 'redirectUri') && <Form.Item noStyle shouldUpdate={(a, b) => a.values?.redirectUri !== b.values?.redirectUri}>
      {({ getFieldValue }) => getFieldValue(['values', 'redirectUri']) ? <div style={{ marginBottom: 20 }}><Text type="secondary">允许回调地址：</Text><Text copyable>{getFieldValue(['values', 'redirectUri'])}</Text></div> : null}
    </Form.Item>}
    {!!manifest?.provisioningCredentialFields?.length && <Collapse ghost items={[{ key: 'management', label: '自动发现登录方式（可选）', children: <>
      <Alert type="info" showIcon style={{ marginBottom: 16 }} message="管理凭据仅用于读取上游方式，独立于用户登录凭据。全部留空可稍后配置。" />
      {manifest.provisioningCredentialFields.map(item => field(item, 'managementCredential', item.type === 'secret'))}
    </> }]} />}
    {fields.some(item => item.advanced) && <Collapse ghost items={[{ key: 'advanced', label: '高级协议配置', children: fields.filter(item => item.advanced).map(item => field(item, 'values')) }]} />}
  </>;
}
