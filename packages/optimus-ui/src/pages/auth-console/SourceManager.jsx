import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Descriptions, Empty, Form, Input, List, Select, Space, Steps, Table, Tabs, Tag, Typography, message } from 'antd';
import { ArrowLeftOutlined, PlusOutlined } from '@ant-design/icons';
import PermButton from '../../shared/components/PermButton';
import { authConsoleApi } from '../../apis/auth';
import PublishDrawer from './PublishDrawer';
import AuthActionMenu from './AuthActionMenu';
import ProviderConnectionPanel from './providers/ProviderConnectionPanel';
import ProviderConnectionFields from './providers/ProviderConnectionFields';
import { requireSuccess } from './auth-result';
import { methodName, methodLabel, providerLabel, reasonText, sourceList, sourceMethods, sourceValues } from './source-model';
import { safeDashboardUrl } from './providers/panel-registry';

const { Title, Text, Paragraph } = Typography;
function useDirectory(source, summary) {
  const [directory, setDirectory] = useState(null);
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (source?.sourceType !== 'integration') { setDirectory(null); return; }
    setLoading(true);
    try { setDirectory(requireSuccess(await authConsoleApi.integrationMethods(source.sourceKey))); }
    catch (error) { message.error(error.message); setDirectory(null); }
    finally { setLoading(false); }
  }, [source?.sourceType, source?.sourceKey]);
  useEffect(() => { void reload(); }, [reload, source?.credentialVersion, source?.enabled, summary.connections]); // refresh after configuration writes
  return { directory, methods: sourceMethods(source, summary, directory), reload, loading };
}

export function MethodPanel({ source, summary, directoryState, onSaved, onConfigure }) {
  const { directory, methods, reload, loading } = directoryState;
  const [working, setWorking] = useState(null);
  const [publishing, setPublishing] = useState(null);
  const refresh = async () => { await onSaved(); await reload(); };
  const perform = async (key, operation) => {
    setWorking(key);
    try { requireSuccess(await operation()); await refresh(); }
    catch (error) { message.error(error.message); }
    finally { setWorking(null); }
  };
  const connectionFor = method => summary.connections.find(item => item.connectionKey === method.connectionKey);
  const publicationsFor = method => summary.bindings.filter(binding => binding.enabled &&
    String(binding.connectionId) === String(connectionFor(method)?.connectionId ?? method.connectionId));
  const ready = method => method.supported && source.enabled && method.localEnabled && method.upstreamState !== 'disabled' && method.check?.configuration === 'passed';
  const needsConfiguration = method => source.enabled && method.localEnabled && method.check?.configuration === 'failed' && onConfigure && !publicationsFor(method).length;
  const columns = [
    { title: '登录方式', key: 'method', width: 220, render: (_, method) => <Space direction="vertical" size={2}><Text strong>{methodName(method)}</Text>
      <Text type="secondary">{method.slug || method.kind} · {method.icon || method.slug || 'custom'}</Text>
      {method.connectionKey && <Text type="secondary" ellipsis={{ tooltip: method.connectionKey }} style={{ maxWidth: 180, display: 'block' }} copyable={{ text: method.connectionKey }}>方式 ID：{method.connectionKey}</Text>}
      {method.check?.configuration === 'failed' && method.connectionKey && <Text type="secondary">{method.check?.message || reasonText(method.check?.reasonCode)}</Text>}</Space> },
    { title: '项目发布', width: 190, key: 'projects', render: (_, method) => {
      const published = publicationsFor(method);
      return published.length ? <Space direction="vertical" size={4}>
        <Tag color="green">已发布 · {published.length} 个项目</Tag>
        <Text type="secondary">{published.map(binding => summary.realms.find(item => String(item.realmId) === String(binding.realmId))?.name || '项目').join('、')}</Text>
      </Space> : <Tag>未发布</Tag>;
    } },
    { title: '能力目录', width: 105, key: 'listed', render: (_, method) => <Tag color="green">适配器已提供</Tag> },
    { title: '适配器支持', width: 140, dataIndex: 'supported', render: value => value ? '已支持' : <Text type="secondary">适配器暂不支持</Text> },
    { title: '平台许可', width: 100, key: 'local', render: (_, method) => method.connectionKey ? <Tag>{!source.enabled ? '来源已暂停' : method.localEnabled ? '允许新登录' : '方式已暂停'}</Tag> : method.supported ? '待接入' : '—' },
    { title: '配置', width: 120, key: 'check', render: (_, method) => !method.supported ? <Text type="secondary">等待执行适配器</Text> : <Tag color={method.check?.configuration === 'passed' ? 'green' : undefined}>{method.check?.configuration === 'passed' ? '配置已就绪' : '需要配置'}</Tag> },
    { title: '操作', key: 'actions', width: 205, fixed: 'right', render: (_, method) => <Space>
      {!method.connectionKey ? method.supported ? <PermButton code="platform:auth:write" what="接入登录方式" size="small" disabled={!source.enabled || method.upstreamState === 'disabled'}
        loading={working === method.methodKey} onClick={() => perform(method.methodKey, () => authConsoleApi.importIntegrationMethod(source.sourceKey, method.methodKey, {}))}>接入此方式</PermButton> : <Text type="secondary">等待适配器支持</Text> : <>
        {needsConfiguration(method) && <PermButton code="platform:auth:write" what="完成来源接入" size="small" onClick={onConfigure}>完成接入</PermButton>}
        {!needsConfiguration(method) ? <PermButton code="platform:auth:write" what="管理项目发布" size="small" disabled={!publicationsFor(method).length && !ready(method)}
          onClick={() => setPublishing(connectionFor(method))}>{publicationsFor(method).length ? '管理发布' : '发布到项目'}</PermButton> : null}
        <AuthActionMenu ariaLabel={methodName(method) + '的更多操作'} loading={working === method.methodKey} items={[
          ...(source.sourceType === 'integration' ? [{ key: 'check', label: '检查配置', onClick: () => perform(method.methodKey, () => authConsoleApi.checkConnection(method.connectionKey)) }] : []),
          { key: 'status', label: method.localEnabled ? '暂停新登录' : '启用新登录', onClick: () => perform(method.methodKey, () => authConsoleApi.setConnectionStatus(method.connectionKey, !method.localEnabled, 'pause')) },
          { key: 'revoke', label: '停用并结束已有会话', danger: true,
            confirm: { title: `停用「${methodName(method)}」并结束已有会话？`, content: '影响所有项目中通过这条路径建立的会话。账号和其他路径的会话保留；重新启用不会恢复已结束的会话。', okText: '停用并结束会话', cancelText: '取消' },
            onClick: () => perform(method.methodKey, () => authConsoleApi.setConnectionStatus(method.connectionKey, false, 'revoke')) },
        ]} />
      </>}
    </Space> },
  ];
  const manifestHasDiscovery = source.sourceType === 'integration';
  return <>
    <div className="auth-section-toolbar"><Space wrap>
      <Text type="secondary">登录方式由适配器能力目录提供；配置就绪后即可发布。</Text>
    </Space><Space>
      <PermButton code="platform:auth:write" what="检查认证来源" onClick={() => perform('sync', () => manifestHasDiscovery ? authConsoleApi.inspect(source.sourceKey) : authConsoleApi.checkConnection(source.sourceKey))} loading={working === 'sync' || loading}>{manifestHasDiscovery ? '检查供应商' : '检查配置'}</PermButton>
    </Space></div>
    {directory?.integration.syncStatus === 'failed' && <Alert type="warning" showIcon message="探测状态暂时未知" description="保留此前的观测。探测失败不会单独停止已验证的登录；已有明确关闭证据仍有效。" style={{ marginBottom: 16 }} />}
    {directory?.observedAt && <Paragraph type="secondary">最近同步：{new Date(directory.observedAt).toLocaleString()} · {directory.inspection?.coverage?.description || (directory.complete ? '适配器已读取能力目录' : '部分目录或未知')}</Paragraph>}
    <Paragraph type="secondary">发布决定项目 API / SDK 的暴露范围。暂停来源或方式会停止新登录，保留项目发布配置。</Paragraph>
    <Space wrap style={{ marginBottom: 16 }}>{(directory?.inspection?.actions || []).filter(action => action.kind === 'open_dashboard' && safeDashboardUrl(action.url)).map(action => <Button key={action.key} href={action.url} target="_blank" rel="noopener noreferrer">{action.label}</Button>)}</Space>
    <Table rowKey="methodKey" columns={columns} dataSource={methods} pagination={false} scroll={{ x: 1060 }} loading={loading}
      locale={{ emptyText: <Empty description="尚无已开启的登录方式。请完成供应商连接，在供应商后台配置后重新检查。" /> }} />
    <PublishDrawer connection={publishing ? summary.connections.find(item => item.connectionKey === publishing.connectionKey) || publishing : null}
      summary={summary} sourceName={source.name} onSaved={refresh} onClose={() => setPublishing(null)} />
  </>;
}

function CheckRecords({ source }) {
  const [records, setRecords] = useState(null);
  useEffect(() => {
    let active = true;
    void authConsoleApi.sourceChecks(source.sourceType, source.sourceKey).then(result => { if (active && result.success) setRecords(result.data); });
    return () => { active = false; };
  }, [source.sourceType, source.sourceKey]);
  return <>
    <Descriptions column={1} size="small">
      <Descriptions.Item label="最近探测">{records?.observedAt ? new Date(records.observedAt).toLocaleString() : '尚未同步'}</Descriptions.Item>
      <Descriptions.Item label="探测结果">{({ 'runtime-probed': '探测完成', unknown: '未知', needs_setup: '需要完成接入', failed: '读取失败', manual: '待检查' })[records?.syncStatus] || '不适用'}</Descriptions.Item>
    </Descriptions>
    <Paragraph type="secondary">能力目录由适配器提供；平台只记录同步时间和配置检查结果。</Paragraph>
  </>;
}

function SourceWizard({ initialSource, catalog, summary, onSaved, onClose }) {
  const [step, setStep] = useState(initialSource ? 1 : 0);
  const [source, setSource] = useState(initialSource);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [form] = Form.useForm();
  const kind = Form.useWatch('providerKind', { form, preserve: true });
  const manifest = catalog.find(item => item.providerKind === kind);
  const directoryState = useDirectory(source, summary);
  useEffect(() => {
    if (!manifest) return;
    const existing = sourceValues(initialSource);
    const values = Object.fromEntries((manifest.sourcePublicFields || []).map(field => [field.key, existing[field.key] ?? field.defaultValue]).filter(([, value]) => value !== undefined));
    form.setFieldsValue({ values, ...(initialSource ? { displayName: initialSource.name } : {}) });
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { form.setFieldsValue({ providerKind: initialSource?.providerKind }); }, [form, initialSource]);
  const choose = value => {
    form.resetFields(); form.setFieldsValue({ providerKind: value, displayName: providerLabel(value, catalog) }); setFailure(null);
  };
  const save = async () => {
    try {
      await form.validateFields(); setBusy(true); setFailure(null);
      const values = form.getFieldsValue(true);
      const body = { displayName: values.displayName, values: values.values };
      const data = requireSuccess(source ? await authConsoleApi.configureSource(source.sourceType, source.sourceKey, body) : await authConsoleApi.createSource({ ...body, providerKind: values.providerKind }));
      const saved = source ? { ...source, ...data, name: data.displayName || values.displayName } :
        { ...data.source, sourceType: data.sourceType, sourceKey: data.sourceKey, providerKind: values.providerKind, name: data.source.displayName || values.displayName };
      setSource(saved);
      for (const field of manifest.runtimeSecretFields || []) form.setFieldValue(['values', field.key], undefined);
      await onSaved(); setStep(2); message.success('连接配置已保存，接下来选择登录方式');
    } catch (error) { if (!error.errorFields) setFailure(error.message); }
    finally { setBusy(false); }
  };
  const currentSource = source ? { ...source, ...summary.connections.find(item => source.sourceType === 'connection' && item.connectionKey === source.sourceKey) } : null;
  return <section className="auth-source-wizard">
    <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => onClose(source)}>返回认证来源</Button>
    <Title level={3}>{initialSource ? '编辑认证来源' : '接入认证来源'}</Title>
    <Paragraph type="secondary">连接配置由此来源的登录方式共用。项目发布时无需再次填写凭据。</Paragraph>
    <Steps current={step} size="small" items={['选择来源', '连接配置', '选择方式与发布'].map(title => ({ title }))} />
    {failure && <Alert type="error" showIcon message="配置未保存" description={failure} style={{ marginTop: 24 }} />}
    <Form form={form} layout="vertical" className="auth-source-form" preserve>
      {step === 0 && <>
        <Form.Item name="providerKind" label="认证来源类型" rules={[{ required: true }]}><Select placeholder="选择供应商或平台内置认证" onChange={choose}
          options={catalog.filter(item => item.sourceKind).map(item => ({ value: item.providerKind, label: item.displayName || item.providerKind }))} /></Form.Item>
        <Form.Item name="displayName" label="来源名称" extra="例如：主认证、产品账号。用于后台识别与前台按钮命名。" rules={[{ required: true, whitespace: true, max: 100 }]}><Input /></Form.Item>
      </>}
      {step === 1 && <>
        <Form.Item name="displayName" label="来源名称" rules={[{ required: true, whitespace: true, max: 100 }]}><Input /></Form.Item>
        <Paragraph type="secondary">{manifest?.displayName} · {manifest?.sourceKind === 'local' ? '平台内置方式无需外部凭据。' : '保存后凭据不会回显。请使用实际登录应用的配置。'}</Paragraph>
        <ProviderConnectionFields manifest={manifest} editing={!!source} hasCredential={!!source?.credentialRef} source={source} form={form} />
      </>}
    </Form>
    {step === 2 && currentSource && <MethodPanel source={currentSource} summary={summary} directoryState={directoryState} onSaved={onSaved} onConfigure={() => setStep(1)} />}
    <div className="auth-wizard-footer">
      <Space>
        {step === 0 && <PermButton code="platform:auth:write" what="配置认证来源" type="primary" onClick={async () => { try { await form.validateFields(); setStep(1); } catch {} }}>填写连接配置</PermButton>}
        {step === 1 && <><PermButton code="platform:auth:write" what="保存认证来源" type="primary" loading={busy} onClick={save}>保存并选择登录方式</PermButton>{!source && <Button onClick={() => setStep(0)}>上一步</Button>}</>}
        {step === 2 && <Button onClick={() => setStep(1)}>编辑连接配置</Button>}
        {source && <Button type="text" onClick={() => onClose(source)}>完成接入</Button>}
      </Space>
    </div>
  </section>;
}

export default function SourceManager({ integrations, summary, catalog, onSaved }) {
  const [selected, setSelected] = useState(null);
  const [wizard, setWizard] = useState(null);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [detailTab, setDetailTab] = useState('methods');
  const [deleting, setDeleting] = useState(false);
  const sources = sourceList(integrations, summary.connections, catalog);
  const source = sources.find(item => item.sourceType + ':' + item.sourceKey === selected) || sources[0];
  const directoryState = useDirectory(source, summary);
  useEffect(() => { setDetailTab('methods'); }, [source?.sourceType, source?.sourceKey]);
  useEffect(() => {
    if (!settingsDirty) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [settingsDirty]);
  const manageStatus = async action => {
    try {
      const enabled = action === 'enable';
      requireSuccess(source.sourceType === 'integration'
        ? await authConsoleApi.setIntegrationStatus(source.sourceKey, { enabled, sessionAction: action === 'revoke' ? 'revoke' : 'pause' })
        : await authConsoleApi.setConnectionStatus(source.sourceKey, enabled, action === 'revoke' ? 'revoke' : 'pause'));
      await onSaved(); await directoryState.reload();
    } catch (error) { message.error(error.message); }
  };
  const deleteSource = async () => {
    setDeleting(true);
    try {
      requireSuccess(await authConsoleApi.deleteIntegration(source.sourceKey));
      setSettingsDirty(false); setSelected(null); await onSaved();
      message.success('认证来源已删除，上游项目保持原样。');
    } catch (error) { message.error(error.message); }
    finally { setDeleting(false); }
  };
  if (wizard) return <SourceWizard initialSource={wizard.source} catalog={catalog} summary={summary} onSaved={onSaved}
    onClose={saved => { if (saved) setSelected(saved.sourceType + ':' + saved.sourceKey); setWizard(null); }} />;
  return <>
    <div className="auth-section-toolbar"><div><Title level={4} style={{ margin: 0 }}>认证来源</Title><Text type="secondary">接入一次，登录方式共用连接配置。</Text></div>
      <Space>
        <PermButton code="platform:auth:write" what="新建认证来源" type="primary" icon={<PlusOutlined />} onClick={() => setWizard({ source: null })}>接入认证来源</PermButton>
      </Space></div>
    {!sources.length ? <Empty description="接入一个供应商或平台内置认证，随后选择登录方式发布到项目。" /> :
      <div className="auth-console-layout">
        <nav aria-label="认证来源列表"><List dataSource={sources} renderItem={item => <List.Item className="auth-source-list-item">
          <button className={'auth-source-select' + (source.sourceType === item.sourceType && source.sourceKey === item.sourceKey ? ' is-selected' : '')}
            aria-pressed={source.sourceType === item.sourceType && source.sourceKey === item.sourceKey}
            onClick={() => { if (settingsDirty && !window.confirm('连接配置尚未保存，确认切换来源？')) return; setSettingsDirty(false); setSelected(item.sourceType + ':' + item.sourceKey); }}><strong>{item.name}</strong><span>{item.providerName} · {item.enabled ? '允许新登录' : '已暂停'}</span></button>
        </List.Item>} /></nav>
        <section className="auth-source-detail">
          <div className="auth-section-toolbar"><div><Title level={4} style={{ margin: 0 }}>{source.name}</Title><Space><Text type="secondary">{source.providerName}</Text><Tag>{source.enabled ? '允许新登录' : '已暂停'}</Tag></Space></div>
            <AuthActionMenu label="来源操作" ariaLabel="来源操作" size="middle" loading={deleting} items={[
              { key: 'status', label: source.enabled ? '暂停来源的新登录' : '启用来源的新登录', onClick: () => manageStatus(source.enabled ? 'pause' : 'enable') },
              { key: 'revoke', label: '停用来源并结束已有会话', danger: true,
                confirm: { title: `停用来源「${source.name}」并结束已有会话？`, content: '影响此来源所有登录方式及所有项目中的相关会话。账号保留，重新启用不会恢复已结束的会话。', okText: '停用并结束会话', cancelText: '取消' }, onClick: () => manageStatus('revoke') },
              ...(source.sourceType === 'integration' ? [{ key: 'delete', label: '删除来源', danger: true,
                confirm: { title: `删除认证来源「${source.name}」？`, content: '没有关联用户时，将清理本地登录方式、项目绑定及独占凭据。上游项目保持原样。', okText: '删除来源', cancelText: '取消' }, onClick: deleteSource }] : []),
            ]} /></div>
          <Tabs key={source.sourceType + ':' + source.sourceKey} activeKey={detailTab} onChange={setDetailTab} items={[
            { key: 'methods', label: '登录方式', children: <MethodPanel source={source} summary={summary} directoryState={directoryState} onSaved={onSaved} onConfigure={() => setDetailTab('connect')}
               /> },
            { key: 'connect', label: '接入与检查', children: <ProviderConnectionPanel key={source.sourceKey} source={source} manifest={catalog.find(item => item.providerKind === source.providerKind)}
              onSaved={async () => { await onSaved(); await directoryState.reload(); }} onDirtyChange={setSettingsDirty} /> },
            { key: 'checks', label: '检查记录', children: <CheckRecords source={source} /> },
          ]} />
        </section>
      </div>}

  </>;
}
