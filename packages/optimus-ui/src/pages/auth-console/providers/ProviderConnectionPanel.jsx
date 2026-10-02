import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Collapse, Descriptions, Form, Space, Spin, Typography } from 'antd';
import PermButton from '../../../shared/components/PermButton';
import { authConsoleApi } from '../../../apis/auth';
import { requireSuccess } from '../useAuthTrial';
import { sourceValues } from '../source-model';
import ProviderConnectionFields from './ProviderConnectionFields';
import { safeDashboardUrl } from './panel-registry';

const { Text } = Typography;
export default function ProviderConnectionPanel({ source, manifest, onSaved, onDirtyChange = () => {} }) {
  const [form] = Form.useForm();
  const [inspection, setInspection] = useState(null), [busy, setBusy] = useState(false), [failure, setFailure] = useState(null);
  const alive = useRef(true), requestId = useRef(0);
  const currentScope = useRef(source.sourceKey);
  currentScope.current = source.sourceKey;
  const isCurrent = () => alive.current && currentScope.current === source.sourceKey;
  const api = useMemo(() => ({ read: () => authConsoleApi.inspection(source.sourceKey), inspect: () => authConsoleApi.inspect(source.sourceKey),
    save: values => authConsoleApi.configureSource(source.sourceType, source.sourceKey, { displayName: source.name, values }) }), [source.sourceKey, source.sourceType, source.name]);
  const read = useCallback(async () => {
    if (source.sourceType !== 'integration') return;
    const request = ++requestId.current;
    try { const data = requireSuccess(await api.read()); if (alive.current && request === requestId.current) { setInspection(data); setFailure(null); } }
    catch (error) { if (alive.current && request === requestId.current) setFailure(error.message); }
  }, [api, source.sourceType]);
  useEffect(() => {
    alive.current = true;
    const existing = sourceValues(source);
    const values = Object.fromEntries((manifest?.sourcePublicFields || []).map(field => [field.key, existing[field.key] ?? field.defaultValue]).filter(([, value]) => value !== undefined));
    form.setFieldsValue({ values }); void read();
    return () => { alive.current = false; requestId.current++; form.resetFields(); };
  }, [form, read, source.sourceKey, manifest]); // source snapshots refresh via explicit actions
  const refresh = async () => {
    setBusy(true);
    try { const data = requireSuccess(await api.inspect()); if (isCurrent()) { setInspection(data); setFailure(null); await onSaved(); } }
    catch (error) { if (isCurrent()) setFailure(error.message); }
    finally { if (isCurrent()) setBusy(false); }
  };
  const save = async () => {
    try {
      await form.validateFields(); setBusy(true);
      const values = form.getFieldValue('values');
      requireSuccess(await api.save(values));
      if (!isCurrent()) return;
      for (const field of manifest.runtimeSecretFields || []) form.setFieldValue(['values', field.key], undefined);
      onDirtyChange(false); setFailure(null);
      if (source.sourceType === 'integration') {
        const inspected = requireSuccess(await api.inspect());
        if (!isCurrent()) return;
        setInspection(inspected);
      }
      await onSaved();
    } catch (error) { if (isCurrent() && !error.errorFields) setFailure(error.message); }
    finally { if (isCurrent()) setBusy(false); }
  };
  return <>
    <Typography.Paragraph type="secondary">检查只读取供应商能力，不发起用户登录。需要验证时，在“登录方式”中主动选择试登录。</Typography.Paragraph>
    {failure && <Alert type="error" showIcon message="接入检查未完成" description={failure} style={{ marginBottom: 16 }} />}
    {source.sourceType === 'integration' && !inspection && !failure && <Spin />}
    {inspection && <>
      <Descriptions column={1} size="small" style={{ marginBottom: 16 }}>
        <Descriptions.Item label="连接检查">{({ ready: '检查通过，仍需验证登录', needs_setup: '需要完成接入', unknown: '当前无法确认' })[inspection.connectionStatus]}</Descriptions.Item>
        <Descriptions.Item label="最近检查">{new Date(inspection.observedAt).toLocaleString()}</Descriptions.Item>
        <Descriptions.Item label="探测范围">{inspection.coverage.description}</Descriptions.Item>
      </Descriptions>
      {(inspection.issues || []).map(issue => <Alert key={issue.code} type={inspection.connectionStatus === 'ready' ? 'info' : 'warning'} showIcon message={issue.message} style={{ marginBottom: 12 }} />)}
      <Space wrap style={{ marginBottom: 20 }}>
        {(inspection.actions || []).filter(action => action.kind === 'open_dashboard' && safeDashboardUrl(action.url)).map(action => <Button key={action.key} href={action.url} target="_blank" rel="noopener noreferrer">{action.label}</Button>)}
        <PermButton code="platform:auth:write" what="检查供应商连接" onClick={refresh} loading={busy}>重新检查</PermButton>
      </Space>
    </>}
    {!manifest ? <Alert type="warning" message="当前部署缺少此来源的配置插件" /> : <Form form={form} layout="vertical" disabled={busy} onValuesChange={() => onDirtyChange(true)} style={{ maxWidth: 700 }}>
      <ProviderConnectionFields manifest={manifest} editing hasCredential={!!source.credentialRef} source={source} form={form} inspection={inspection} api={api} onChanged={refresh} busy={busy} onDirtyChange={onDirtyChange} />
      <PermButton code="platform:auth:write" what="保存来源连接" type="primary" loading={busy} onClick={save}>保存连接并检查</PermButton>
    </Form>}
    <Collapse ghost style={{ marginTop: 24 }} items={[{ key: 'technical', label: '高级信息与 SDK 标识', children: <Text copyable>{source.sourceKey}</Text> }]} />
  </>;
}
