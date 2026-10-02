import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Descriptions, Modal, Space, Spin, Table, Typography } from 'antd';
import { useTheme } from '../../../theme/useTheme';
import { authConsoleApi } from '../../../apis/auth';
import { requireSuccess } from '../useAuthTrial';
import { providerPanels, safeDashboardUrl } from './panel-registry';

const { Text } = Typography;
const reasons = { reauthorization_required: '授权已失效，请重新授权。', scope_insufficient: '当前授权权限不足，请调整管理权限后重新授权。', provider_management_unavailable: '暂时无法读取供应商配置，请稍后重试。' };
const labels = { googleEnabled: 'Google 开关', googleClientId: 'Google Client ID', googleSecretConfigured: 'Google Secret', redirects: '允许回调', runtimeCredentialConfigured: '运行凭据（自动读取或创建）' };
const showValue = value => Array.isArray(value) ? value.join('\n') : typeof value === 'boolean' ? value ? '开启 / 已配置' : '关闭 / 未配置' : String(value ?? '—');

class PanelBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <Alert type="error" message="供应商管理面板加载失败" description="可刷新重试，或前往供应商后台配置。" /> : this.props.children; }
}

export default function ProviderSettingsPanel({ source, descriptor, onSaved, onDirtyChange, requestReauthorization }) {
  const { theme } = useTheme();
  const [view, setView] = useState(null);
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [resetVersion, setResetVersion] = useState(0);
  const change = useRef(null);
  const alive = useRef(true);
  const sequence = useRef(0);
  const Component = providerPanels.get(source.providerKind, descriptor?.panelKey);
  const api = useMemo(() => ({ read: () => authConsoleApi.managementSettings(source.sourceKey), preview: data => authConsoleApi.previewSettings(source.sourceKey, data), update: data => authConsoleApi.updateSettings(source.sourceKey, data) }), [source.sourceKey]);
  const load = useCallback(async () => {
    const request = ++sequence.current;
    try { const data = requireSuccess(await api.read()); if (alive.current && request === sequence.current) { setView(data); setFailure(null); } }
    catch (error) { if (alive.current && request === sequence.current) setFailure(error.message); }
  }, [api]);
  useEffect(() => {
    alive.current = true;
    if (descriptor) void load();
    return () => { alive.current = false; sequence.current++; change.current = null; };
  }, [load, descriptor]);
  const dashboard = safeDashboardUrl(view?.dashboardUrl);
  const submit = async (operationKey, input) => {
    setBusy(true); setFailure(null);
    try {
      const draft = { operationKey, input, expectedRevision: view.revision };
      const data = requireSuccess(await api.preview(draft));
      if (alive.current) { change.current = draft; setPreview(data); }
    } catch (error) { if (alive.current) setFailure(error.message); }
    finally { if (alive.current) setBusy(false); }
  };
  const save = async () => {
    const draft = change.current;
    if (!draft) return;
    setBusy(true);
    try {
      const data = requireSuccess(await api.update(draft));
      if (!alive.current) return;
      setResult({ ...data, operationKey: draft.operationKey }); setPreview(null); onDirtyChange(false);
      await load(); await onSaved();
    } catch (error) { if (alive.current) setFailure(error.message); }
    finally {
      change.current = null;
      if (alive.current) { setBusy(false); setPreview(null); setResetVersion(version => version + 1); }
    }
  };
  const refresh = async () => {
    setBusy(true);
    try { requireSuccess(await authConsoleApi.refreshIntegration(source.sourceKey)); await load(); await onSaved(); }
    catch (error) { if (alive.current) setFailure(error.message); }
    finally { if (alive.current) setBusy(false); }
  };
  return <>
    <div className="auth-section-toolbar"><Text type="secondary">管理当前供应商项目的认证配置。上游设置与平台发布分别控制。</Text><Space wrap>
      {dashboard && <Button href={dashboard} target="_blank" rel="noopener noreferrer">前往供应商后台配置</Button>}
      <Button onClick={refresh} disabled={busy}>同步状态</Button>
    </Space></div>
    {failure && <Alert type="error" showIcon message="配置操作未完成" description={failure} style={{ marginBottom: 16 }} />}
    {result && <Alert type={result.status === 'verified' ? 'success' : 'warning'} showIcon message={result.status === 'verified' ? result.operationKey === 'runtime.prepare' ? '运行凭据已准备并加密保存' : '上游设置已保存并读回验证' : result.status === 'pending' ? '结果待确认，请同步实际状态' : '供应商拒绝更新'} description="配置匹配不等于真实登录成功，也不会自动发布到项目。" style={{ marginBottom: 16 }} />}
    {result?.requiredScope === 'secrets:write' && <Alert type="warning" message="自动创建 Publishable Key 需要 Secrets Write" description="请为 OAuth App 开启该权限后重新授权，平台会自动创建并保存，无需手动复制 Key。" action={requestReauthorization && <Button onClick={requestReauthorization}>重新授权</Button>} style={{ marginBottom: 16 }} />}
    {!descriptor || !Component ? <Alert type="info" message="此来源暂未提供本地管理面板" description="可使用已有方式目录，或在供应商后台配置后同步。" /> : !view ? <Spin /> : view.status !== 'ready' ?
      <Alert type="warning" showIcon message="上游设置暂不可用" description={reasons[view.reasonCode] || '请检查管理授权。'} action={requestReauthorization && <Button onClick={requestReauthorization}>重新授权</Button>} /> : <>
        {view.operations.some(op => op.availability === 'unknown') && <Text type="secondary">授权未返回完整权限清单，保存时由供应商校验写权限。</Text>}
        {view.operations.some(op => op.availability === 'denied') && <Alert type="warning" message="当前授权缺少写权限" action={requestReauthorization && <Button onClick={requestReauthorization}>重新授权</Button>} />}
        <Descriptions column={1} size="small" style={{ margin: '16px 0' }}><Descriptions.Item label="认证来源">{source.name}</Descriptions.Item><Descriptions.Item label="最近读取">{new Date(view.observedAt).toLocaleString()}</Descriptions.Item></Descriptions>
        <PanelBoundary><Suspense fallback={<Spin />}><Component integration={{ integrationKey: source.sourceKey, providerKind: source.providerKind, publicConfig: source.publicConfig }} view={view} busy={busy} resetVersion={resetVersion}
          onSubmit={submit} onDirtyChange={onDirtyChange} requestReauthorization={requestReauthorization} locale="zh-CN" theme={theme} /></Suspense></PanelBoundary>
      </>}
    <Modal open={!!preview} title="确认上游配置修改" okText="保存并验证" cancelText="取消" confirmLoading={busy} onOk={save} onCancel={() => { if (!busy) { setPreview(null); change.current = null; } }}>
      <Text>目标来源：{source.name} · {source.publicConfig?.projectRef || source.sourceKey}</Text>
      <Table rowKey="field" pagination={false} size="small" dataSource={preview?.changes || []} columns={[{ title: '字段', dataIndex: 'field', render: field => labels[field] || field }, { title: '当前', dataIndex: 'before', render: showValue }, { title: '修改后', dataIndex: 'after', render: showValue }]} locale={{ emptyText: '没有需要修改的配置' }} />
    </Modal>
  </>;
}
