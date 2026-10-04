import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Form, Input, InputNumber, Select, Space, Spin, Switch, Typography, message } from 'antd';
import PermButton from '../../../shared/components/PermButton';
import { authConsoleApi } from '../../../apis/auth';
import { requireSuccess } from '../auth-result';
import SourceFields from '../SourceFields';

const documentationUrl = value => { try { const url = new URL(value); return url.protocol === 'https:' ? url.href : null; } catch { return null; } };

export default function BetterAuthConnect(props) {
  const { source, onChanged } = props;
  const [snapshot, setSnapshot] = useState(null), [selected, setSelected] = useState('email');
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState(null);
  const [methodForm] = Form.useForm(), requestId = useRef(0);
  const entries = [...(snapshot?.values?.methods || []), ...(snapshot?.values?.delivery || [])];
  const method = entries.find(item => item.methodKey === selected);
  const load = async () => {
    if (!source?.sourceKey) return;
    const id = ++requestId.current;
    try { const result = requireSuccess(await authConsoleApi.providerSettings(source.sourceKey)); if (id === requestId.current) {
      setSnapshot(result); setSelected(previous => result.values.methods.some(method => method.methodKey === previous) ? previous : result.values.methods[0]?.methodKey); setFailure(null);
    } }
    catch (error) { if (id === requestId.current) setFailure(error.message); }
  };
  useEffect(() => { setSnapshot(null); void load(); return () => { requestId.current++; }; }, [source?.sourceKey]);
  useEffect(() => {
    if (!method) return;
    methodForm.resetFields();
    if (method) methodForm.setFieldsValue({ enabled: method.enabled, ...Object.fromEntries((method.fields || []).filter(field => field.type !== 'secret').map(field => [field.key, method[field.key]])) });
  }, [method, snapshot?.revision, methodForm]);
  const save = async () => {
    try {
      const input = await methodForm.validateFields(); setBusy(true);
      for (const field of method.fields || []) if (field.type === 'secret' && !input[field.key]) delete input[field.key];
      const next = requireSuccess(await authConsoleApi.saveProviderSettings(source.sourceKey, { operationKey: 'configure', expectedRevision: snapshot.revision, input: { key: selected, values: input } }));
      setSnapshot(next); setFailure(null); message.success(method.category === 'delivery' ? '发送通道配置已保存' : '登录方式已保存并生效，请在登录方式列表按需发布');
      await onChanged?.();
    } catch (error) { if (!error.errorFields) setFailure(error.message); }
    finally { setBusy(false); }
  };
  return <>
    <Alert type="info" showIcon message="自部署 Better Auth" description="连接配置用于平台接入；下方登录方式设置由 Better Auth 微服务保存和执行。" style={{ marginBottom: 20 }} />
    <SourceFields {...props} />
    {source?.sourceKey && <section style={{ borderTop: '1px solid var(--border-color, #e5e7eb)', paddingTop: 24, marginTop: 12, marginBottom: 24 }}>
      <Typography.Title level={4}>登录方式与发送通道</Typography.Title>
      <Typography.Paragraph type="secondary">配置并启用供应商方式后，再发布到所需项目。关闭这里只停止新登录，已有平台会话可通过来源操作结束。</Typography.Paragraph>
      {failure && <Alert type="warning" showIcon message="供应商设置未完成" description={failure} action={<Button onClick={load}>重新读取</Button>} style={{ marginBottom: 16 }} />}
      {!snapshot && !failure && <Spin />}
      {snapshot && <>
        <Select aria-label="配置 Better Auth 登录方式" showSearch optionFilterProp="label" value={selected} onChange={setSelected} disabled={busy} style={{ width: '100%', marginBottom: 20 }}
          options={entries.map(item => ({ value: item.methodKey, label: item.name + (item.enabled ? item.ready ? ' · 已开启' : ' · 配置未就绪' : ' · 未开启') }))} />
        {method && <Form form={methodForm} component={false} layout="vertical" disabled={busy}>
          {method.help && <Typography.Paragraph type="secondary">{method.help}</Typography.Paragraph>}
          {documentationUrl(method.helpUrl) && <Typography.Paragraph><a href={documentationUrl(method.helpUrl)} target="_blank" rel="noopener noreferrer">查看官方配置说明</a></Typography.Paragraph>}
          {method.dependency && !method.dependencyReady && <Alert type="info" showIcon message={method.dependency === 'mail' ? '请先配置并开启邮件发送（SMTP）' : '请先配置并开启短信发送（Twilio）'} style={{ marginBottom: 16 }} />}
          <Form.Item name="enabled" label={method.category === 'delivery' ? '开启此发送通道' : '开启此登录方式'} valuePropName="checked"><Switch /></Form.Item>
          {(method.fields || []).map(field => <Form.Item key={field.key} name={field.key} label={field.label} extra={field.help || (field.type === 'secret' && method[field.key + 'Configured'] ? '密钥已配置；留空保留，填写则更新' : undefined)}
            valuePropName={field.type === 'boolean' ? 'checked' : 'value'}>
            {field.type === 'boolean' ? <Switch /> : field.type === 'number' ? <InputNumber min={1} max={65535} style={{ width: '100%' }} /> : field.type === 'secret' ? (field.multiline ? <Input.TextArea rows={5} autoComplete="off" placeholder={method[field.key + 'Configured'] ? '已配置，留空保留' : '粘贴完整私钥内容'} /> : <Input.Password autoComplete="new-password" placeholder={method[field.key + 'Configured'] ? '已配置，留空保留' : '填写应用密钥'} />) : <Input />}
          </Form.Item>)}
          {method.callbackUrl && <Typography.Paragraph>在第三方应用后台登记此回调：<Typography.Text copyable>{method.callbackUrl}</Typography.Text></Typography.Paragraph>}
          <Space><PermButton code="platform:auth:write" what="配置 Better Auth 登录方式" loading={busy} onClick={save}>{method.category === 'delivery' ? '保存发送通道' : '保存登录方式'}</PermButton>
            <Typography.Text type="secondary">{method.ready ? '已开启并具备运行配置' : '尚未开启或配置不完整'}</Typography.Text></Space>
        </Form>}
      </>}
    </section>}
  </>;
}
