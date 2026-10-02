import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Collapse, Descriptions, Empty, Form, Input, List, Modal, Select, Space, Steps, Table, Tabs, Tag, Typography, message } from 'antd';
import { ArrowLeftOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import PermButton from '../../shared/components/PermButton';
import { authConsoleApi } from '../../apis/auth';
import SourceFields from './SourceFields';
import PublishDrawer from './PublishDrawer';
import ProviderSettingsPanel from './providers/ProviderSettingsPanel';
import { runtimeCredentialMessage } from './providers/runtime-credential-message';
import useAuthTrial, { requireSuccess } from './useAuthTrial';
import { methodLabel, providerLabel, reasonText, sourceList, sourceMethods, sourceValues } from './source-model';

const { Title, Text, Paragraph } = Typography;
const stateLabel = { enabled: '已开启', disabled: '已关闭', unknown: '未知', not_applicable: '直接配置' };
const checkLabel = { passed: '已通过', pending: '待试登录', unavailable: '不可用', not_imported: '尚未接入' };
const oauthErrorMessages = {
  authorization_cancelled: '已取消 Supabase 授权。',
  oauth_token_exchange_failed: 'Supabase 授权凭据交换失败，请检查 OAuth App 配置后重新授权。',
  oauth_project_list_failed: 'Supabase 授权后无法读取项目，请确认 Projects Read 权限后重新授权。',
  oauth_project_not_authorized: '本次授权未包含原来源的 Supabase 项目，请授权该项目后重试。',
  oauth_state_invalid: 'Supabase 授权流程已失效，请从原来源重新发起授权。',
};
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
  useEffect(() => { void reload(); }, [reload, source?.credentialVersion, source?.enabled, summary.connections]); // refresh after configuration/trial writes
  return { directory, methods: sourceMethods(source, summary, directory), reload, loading };
}

export function MethodPanel({ source, summary, directoryState, onSaved, onConfigure, onPrepareRuntime }) {
  const { directory, methods, reload, loading } = directoryState;
  const [realm, setRealm] = useState(summary.realms[0]?.realmKey);
  const [working, setWorking] = useState(null);
  const [publishing, setPublishing] = useState(null);
  const refresh = async () => { await onSaved(); await reload(); };
  const trial = useAuthTrial(refresh);
  const perform = async (key, operation) => {
    setWorking(key);
    try { requireSuccess(await operation()); await refresh(); }
    catch (error) { message.error(error.message); }
    finally { setWorking(null); }
  };
  const connectionFor = method => summary.connections.find(item => item.connectionKey === method.connectionKey);
  const columns = [
    { title: '登录方式', key: 'method', width: 200, render: (_, method) => <Space direction="vertical" size={2}><Text strong>{method.displayName}</Text>
      {method.check?.signIn !== 'passed' && method.connectionKey && <Text type="secondary">{reasonText(method.check?.reasonCode)}</Text>}</Space> },
    { title: '上游配置', width: 105, dataIndex: 'upstreamState', render: value => <Tag color={value === 'enabled' ? 'green' : value === 'unknown' ? 'orange' : undefined}>{stateLabel[value] || '未知'}</Tag> },
    { title: '平台支持', width: 100, dataIndex: 'supported', render: value => value ? '支持' : <Text type="secondary">尚未接入</Text> },
    { title: '平台开关', width: 100, key: 'local', render: (_, method) => method.connectionKey ? <Tag>{method.localEnabled ? '允许' : '暂停'}</Tag> : '未配置' },
    { title: '登录验证', width: 110, key: 'check', render: (_, method) => <Tag color={method.check?.signIn === 'passed' ? 'green' : undefined}>{method.check?.configuration === 'failed' ? '配置未完成' : checkLabel[method.check?.signIn] || '待验证'}</Tag> },
    { title: '已发布项目', width: 160, key: 'projects', render: (_, method) => {
      const published = (method.realms || []).filter(binding => binding.enabled);
      return published.length ? <Space wrap>{published.map(binding => <Tag key={binding.realmConnectionId}>{summary.realms.find(item => String(item.realmId) === String(binding.realmId))?.name || '项目'}</Tag>)}</Space> : <Text type="secondary">尚未发布</Text>;
    } },
    { title: '操作', key: 'actions', width: 320, render: (_, method) => <Space wrap>
      {!method.connectionKey ? <PermButton code="platform:auth:write" what="接入登录方式" size="small" disabled={!method.supported || !source.enabled || method.upstreamState === 'disabled'}
        loading={working === method.methodKey} onClick={() => perform(method.methodKey, () => authConsoleApi.importIntegrationMethod(source.sourceKey, method.methodKey, {}))}>接入此方式</PermButton> : <>
        {method.check?.configuration === 'failed' && (method.check.reasonCode === 'runtime_publishable_key_missing' && onPrepareRuntime
          ? <PermButton code="platform:auth:write" what="自动准备来源运行凭据" size="small" onClick={onPrepareRuntime}>自动准备运行凭据</PermButton>
          : onConfigure && <PermButton code="platform:auth:write" what="补充来源运行配置" size="small" onClick={onConfigure}>补充连接配置</PermButton>)}
        <PermButton code="platform:auth:write" what="检查登录配置" size="small" loading={working === method.methodKey}
          onClick={() => perform(method.methodKey, () => authConsoleApi.checkConnection(method.connectionKey))}>检查</PermButton>
        {method.kind !== 'password' && <PermButton code="platform:auth:write" what="验证登录方式" size="small" disabled={!source.enabled || !method.localEnabled || method.upstreamState === 'disabled' || method.check?.configuration !== 'passed'}
          loading={trial.pending === method.connectionKey} onClick={() => trial.begin(connectionFor(method), realm)}>试登录</PermButton>}
        <PermButton code="platform:auth:write" what="发布登录方式" size="small" disabled={!source.enabled || !method.localEnabled || method.check?.signIn !== 'passed'}
          onClick={() => setPublishing(connectionFor(method))}>发布到项目</PermButton>
        <PermButton code="platform:auth:write" what="暂停或启用登录方式" size="small" loading={working === method.methodKey}
          onClick={() => perform(method.methodKey, () => authConsoleApi.setConnectionStatus(method.connectionKey, !method.localEnabled, 'pause'))}>{method.localEnabled ? '暂停' : '启用'}</PermButton>
        <PermButton code="platform:auth:write" what="撤销此方式的已有会话" size="small" danger
          confirm={{ title: '停用此方式并撤销所有来源于它的已有会话？', onConfirm: () => perform(method.methodKey, () => authConsoleApi.setConnectionStatus(method.connectionKey, false, 'revoke')) }}>撤销会话</PermButton>
      </>}
    </Space> },
  ];
  const manifestHasDiscovery = source.sourceType === 'integration' && source.provisioningCredentialRef;
  return <>
    <div className="auth-section-toolbar"><Space wrap>
      <Text type="secondary">用于试登录的项目</Text><Select aria-label="用于试登录的项目" style={{ minWidth: 180 }} value={realm} onChange={setRealm}
        options={summary.realms.map(item => ({ value: item.realmKey, label: item.name }))} />
      <Text type="secondary">验证不会自动发布，也不建立业务会话。</Text>
    </Space><Space>
      {manifestHasDiscovery && <PermButton code="platform:auth:write" what="同步上游登录方式" onClick={() => perform('sync', () => authConsoleApi.refreshIntegration(source.sourceKey))} loading={working === 'sync'}>同步上游</PermButton>}
      <Button icon={<ReloadOutlined />} onClick={refresh} loading={loading}>刷新结果</Button>
    </Space></div>
    {source.sourceType === 'integration' && !manifestHasDiscovery && <Alert type="info" showIcon message="未配置自动发现"
      description={source.providerKind === 'better-auth' || source.providerKind === 'oidc' ? '当前提供供应商托管入口，内部登录方式由供应商管理。' : '可在连接配置中填写管理凭据。没有目录证据时，只展示已知的托管能力。'} style={{ marginBottom: 16 }} />}
    {directory?.integration.syncStatus === 'failed' && <Alert type="warning" showIcon message="上游状态暂时未知" description="保留此前的观测。管理读取失败不会单独停止已验证的登录；已有明确关闭证据仍有效。" style={{ marginBottom: 16 }} />}
    {directory?.observedAt && <Paragraph type="secondary">最近同步：{new Date(directory.observedAt).toLocaleString()} · {directory.complete ? '完整目录' : '部分目录或未知'}</Paragraph>}
    <Table rowKey="methodKey" columns={columns} dataSource={methods} pagination={false} scroll={{ x: 1095 }} loading={loading}
      locale={{ emptyText: <Empty description="连接配置已保存，填写管理凭据并同步后可选择登录方式。" /> }} />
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
      <Descriptions.Item label="最近管理同步">{records?.observedAt ? new Date(records.observedAt).toLocaleString() : '尚未同步'}</Descriptions.Item>
      <Descriptions.Item label="管理同步结果">{({ discovered: '完整目录', partial: '部分目录', failed: '读取失败', manual: '手动配置' })[records?.syncStatus] || '不适用'}</Descriptions.Item>
    </Descriptions>
    {(records?.checks || []).map(check => <div className="auth-check-row" key={check.connectionKey}><Text strong>{check.displayName || '登录方式'}</Text>
      <Text type="secondary">最近试登录通过：{check.readiness?.lastSuccessfulAuthAt ? new Date(check.readiness.lastSuccessfulAuthAt).toLocaleString() : '尚未验证'}</Text>
      {check.readiness?.lastConfigurationCheckAt && <Text type="secondary">最近配置检查：{new Date(check.readiness.lastConfigurationCheckAt).toLocaleString()}</Text>}
    </div>)}
    <Title level={5} style={{ marginTop: 24 }}>最近认证尝试</Title>
    <Table rowKey="transactionId" pagination={false} dataSource={records?.authentications || []} columns={[
      { title: '时间', dataIndex: 'createdAt', render: value => new Date(value).toLocaleString() },
      { title: '结果', dataIndex: 'status', render: value => ({ pending: '进行中', consumed: '认证已完成', failed: '未完成认证', expired: '已过期' })[value] || value },
    ]} locale={{ emptyText: '尚无认证尝试。完成试登录后会显示实际结果。' }} />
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
      const management = Object.fromEntries(Object.entries(values.managementCredential || {}).filter(([, value]) => value !== '' && value !== undefined));
      if (Object.keys(management).length && manifest.provisioningCredentialFields.some(field => field.required && !management[field.key])) throw new Error('请完整填写管理凭据，或全部留空稍后配置。');
      const body = { displayName: values.displayName, values: values.values, ...(Object.keys(management).length ? { managementCredential: management } : {}) };
      const data = requireSuccess(source ? await authConsoleApi.configureSource(source.sourceType, source.sourceKey, body) : await authConsoleApi.createSource({ ...body, providerKind: values.providerKind }));
      const saved = source ? { ...source, ...data, name: data.displayName || values.displayName } :
        { ...data.source, sourceType: data.sourceType, sourceKey: data.sourceKey, providerKind: values.providerKind, name: data.source.displayName || values.displayName };
      setSource(saved);
      for (const field of manifest.runtimeSecretFields || []) form.setFieldValue(['values', field.key], undefined);
      form.setFieldValue('managementCredential', undefined);
      await onSaved(); setStep(2); message.success('连接配置已保存，接下来选择并验证登录方式');
    } catch (error) { if (!error.errorFields) setFailure(error.message); }
    finally { setBusy(false); }
  };
  const currentSource = source ? { ...source, ...summary.connections.find(item => source.sourceType === 'connection' && item.connectionKey === source.sourceKey) } : null;
  return <section className="auth-source-wizard">
    <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => onClose(source)}>返回认证来源</Button>
    <Title level={3}>{initialSource ? '编辑认证来源' : '接入认证来源'}</Title>
    <Paragraph type="secondary">连接配置由此来源的登录方式共用。项目发布时无需再次填写凭据。</Paragraph>
    <Steps current={step} size="small" items={['选择来源', '连接配置', '方式与验证', '发布到项目'].map(title => ({ title }))} />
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
        <SourceFields manifest={manifest} editing={!!source} hasCredential={!!source?.credentialRef} />
      </>}
    </Form>
    {step === 2 && currentSource && <MethodPanel source={currentSource} summary={summary} directoryState={directoryState} onSaved={onSaved} onConfigure={() => setStep(1)} />}
    {step === 3 && currentSource && <>
      <Alert showIcon type="info" message="选择已验证方式并发布到项目" description="每个项目独立设置按钮名称与顺序。多条同类登录方式可以同时发布。" style={{ margin: '24px 0' }} />
      <MethodPanel source={currentSource} summary={summary} directoryState={directoryState} onSaved={onSaved} onConfigure={() => setStep(1)} />
    </>}
    <div className="auth-wizard-footer">
      <Space>
        {step === 0 && <PermButton code="platform:auth:write" what="配置认证来源" type="primary" onClick={async () => { try { await form.validateFields(); setStep(1); } catch {} }}>填写连接配置</PermButton>}
        {step === 1 && <><PermButton code="platform:auth:write" what="保存认证来源" type="primary" loading={busy} onClick={save}>保存并选择登录方式</PermButton>{!source && <Button onClick={() => setStep(0)}>上一步</Button>}</>}
        {step === 2 && <><Button type="primary" onClick={() => setStep(3)} disabled={!directoryState.methods.some(item => item.check?.signIn === 'passed')}>选择项目发布</Button><Button onClick={() => setStep(1)}>编辑连接配置</Button></>}
        {step === 3 && <Button type="primary" onClick={() => onClose(source)}>完成</Button>}
        {source && step !== 3 && <Button type="text" onClick={() => onClose(source)}>保存，稍后发布</Button>}
      </Space>
    </div>
  </section>;
}

export default function SourceManager({ integrations, summary, catalog, onSaved }) {
  const [selected, setSelected] = useState(null);
  const [wizard, setWizard] = useState(null);
  const [supabaseFlow, setSupabaseFlow] = useState(null);
  const [supabaseReconnectTarget, setSupabaseReconnectTarget] = useState(null);
  const [supabaseProjects, setSupabaseProjects] = useState([]);
  const [supabaseProject, setSupabaseProject] = useState(null);
  const [supabaseDisplayName, setSupabaseDisplayName] = useState('Supabase');
  const [supabaseBusy, setSupabaseBusy] = useState(false);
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
  useEffect(() => {
    const query = window.location.hash.split('?')[1] || '';
    const params = new URLSearchParams(query);
    const flowId = params.get('supabase_oauth_flow');
    const error = params.get('supabase_oauth_error');
    if (error) message.error(Object.prototype.hasOwnProperty.call(oauthErrorMessages, error) ? oauthErrorMessages[error] : 'Supabase 授权失败，请重新连接。');
    if (!flowId) return;
    void authConsoleApi.supabaseOAuthProjects(flowId).then(result => {
      if (!result.success) { message.error(result.msg || 'Supabase 授权已失效'); return; }
      setSupabaseFlow(flowId); setSupabaseProjects(result.data?.projects || []);
      setSupabaseReconnectTarget(result.data?.reconnectTarget || null);
      if (result.data?.reconnectTarget?.displayName) setSupabaseDisplayName(result.data.reconnectTarget.displayName);
      if (result.data?.projects?.length === 1) setSupabaseProject(result.data.projects[0].ref);
    });
  }, []);
  const connectSupabase = async (integrationKey) => {
    try {
      const result = requireSuccess(await authConsoleApi.startSupabaseOAuth(integrationKey));
      window.location.href = result.authorizationUrl;
    } catch (error) { message.error(error.message); }
  };
  const selectSupabase = async () => {
    if (!supabaseFlow || !supabaseProject || !supabaseDisplayName.trim()) return;
    setSupabaseBusy(true);
    try {
      const result = requireSuccess(await authConsoleApi.selectSupabaseProject({ flowId: supabaseFlow, projectRef: supabaseProject, displayName: supabaseDisplayName }));
      if (result.runtimeCredential === 'publishable-key-required') {
        message.warning(runtimeCredentialMessage(result.runtimeCredentialReason, result.runtimeCredentialRequiredScope), 10);
      } else message.success('Supabase 已连接，发现计划已生成');
      setSupabaseFlow(null); setSupabaseProjects([]); setSupabaseProject(null); await onSaved();
      window.location.hash = '#/auth-console';
    } catch (error) { message.error(error.message); }
    finally { setSupabaseBusy(false); }
  };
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
        <PermButton code="platform:auth:write" what="连接 Supabase" onClick={() => connectSupabase()}>连接 Supabase</PermButton>
        <PermButton code="platform:auth:write" what="新建认证来源" type="primary" icon={<PlusOutlined />} onClick={() => setWizard({ source: null })}>手动接入来源</PermButton>
      </Space></div>
    {!sources.length ? <Empty description="接入一个供应商、Google 直连或平台内置认证，随后选择登录方式发布到项目。" /> :
      <div className="auth-console-layout">
        <nav aria-label="认证来源列表"><List dataSource={sources} renderItem={item => <List.Item className="auth-source-list-item">
          <button className={'auth-source-select' + (source.sourceType === item.sourceType && source.sourceKey === item.sourceKey ? ' is-selected' : '')}
            aria-pressed={source.sourceType === item.sourceType && source.sourceKey === item.sourceKey}
            onClick={() => { if (settingsDirty && !window.confirm('上游设置尚未保存，确认切换来源？')) return; setSettingsDirty(false); setSelected(item.sourceType + ':' + item.sourceKey); }}><strong>{item.name}</strong><span>{item.providerName} · {item.enabled ? '允许新登录' : '已暂停'}</span></button>
        </List.Item>} /></nav>
        <section className="auth-source-detail">
          <div className="auth-section-toolbar"><div><Title level={4} style={{ margin: 0 }}>{source.name}</Title><Space><Text type="secondary">{source.providerName}</Text><Tag>{source.enabled ? '允许新登录' : '已暂停'}</Tag></Space></div>
            <Space wrap><PermButton code="platform:auth:write" what="暂停或启用认证来源" onClick={() => manageStatus(source.enabled ? 'pause' : 'enable')}>{source.enabled ? '暂停来源' : '启用来源'}</PermButton>
              <PermButton code="platform:auth:write" what="撤销来源的已有会话" danger confirm={{ title: '暂停整个来源并撤销所有相关会话？', onConfirm: () => manageStatus('revoke') }}>撤销会话</PermButton>
              {source.sourceType === 'integration' && <PermButton code="platform:auth:write" what="删除没有关联用户的认证来源" danger loading={deleting}
                confirm={{ title: `删除认证来源「${source.name}」？`, description: '没有关联用户时，将清理本地登录方式、项目绑定及独占凭据。上游项目保持原样。', okText: '删除', cancelText: '取消', onConfirm: deleteSource }}>删除来源</PermButton>}
            </Space></div>
          <Tabs key={source.sourceType + ':' + source.sourceKey} activeKey={detailTab} onChange={setDetailTab} items={[
            { key: 'methods', label: '登录方式', children: <MethodPanel source={source} summary={summary} directoryState={directoryState} onSaved={onSaved} onConfigure={() => setWizard({ source })}
              onPrepareRuntime={source.providerKind === 'supabase' && source.provisioningCredentialRef ? () => setDetailTab('upstream') : null} /> },
            ...(source.sourceType === 'integration' ? [{ key: 'upstream', label: '上游设置', children: <ProviderSettingsPanel key={source.sourceKey} source={source} descriptor={catalog.find(item => item.providerKind === source.providerKind)?.settings}
              onSaved={async () => { await onSaved(); await directoryState.reload(); }} onDirtyChange={setSettingsDirty} requestReauthorization={source.providerKind === 'supabase' ? () => connectSupabase(source.sourceKey) : null} /> }] : []),
            { key: 'config', label: '连接配置', children: <>
              <Descriptions column={1} size="small"><Descriptions.Item label="来源类型">{source.providerName}</Descriptions.Item><Descriptions.Item label="服务地址">{source.publicConfig?.projectUrl || source.publicConfig?.issuer || '平台内置，无需外部地址'}</Descriptions.Item>
                <Descriptions.Item label="登录凭据">{source.credentialRef ? '已保存，只能轮换' : source.providerKind === 'username-password' ? '无需外部凭据' : '尚未保存'}</Descriptions.Item>
                <Descriptions.Item label="自动发现">{source.provisioningCredentialRef ? '已配置管理凭据' : '未配置或不支持'}</Descriptions.Item></Descriptions>
              <PermButton code="platform:auth:write" what="编辑来源配置" disabled={!source.providerKind} onClick={() => setWizard({ source })}>编辑连接配置</PermButton>
              {source.sourceType === 'integration' && source.providerKind === 'supabase' && <PermButton code="platform:auth:write" what="重新授权 Supabase" onClick={() => connectSupabase(source.sourceKey)} style={{ marginLeft: 8 }}>重新授权 Supabase</PermButton>}
              <Collapse ghost style={{ marginTop: 24 }} items={[{ key: 'technical', label: '高级信息与 SDK 标识', children: <Space direction="vertical"><Text>来源标识：<Text copyable>{source.sourceKey}</Text></Text>
                {directoryState.methods.filter(item => item.connectionKey).map(item => <Text key={item.connectionKey}>{item.displayName}：<Text copyable>{item.connectionKey}</Text></Text>)}
                <Text type="secondary">SDK 指定登录方式标识时精确执行该路径。显示名称可以修改，标识保持稳定。</Text></Space> }]} />
            </> },
            { key: 'checks', label: '检查记录', children: <CheckRecords source={source} /> },
          ]} />
        </section>
      </div>}
    <Modal open={!!supabaseFlow} title={supabaseReconnectTarget ? '重新授权 Supabase 来源' : '选择 Supabase 项目'} okText={supabaseReconnectTarget ? '更新授权并检查' : '生成发现计划'} cancelText="取消" confirmLoading={supabaseBusy} onOk={selectSupabase} onCancel={() => setSupabaseFlow(null)}>
      {supabaseReconnectTarget && <Paragraph type="secondary">更新当前来源的管理授权。项目保持固定，已有登录方式与项目发布设置保留。</Paragraph>}
      <Form layout="vertical">
        <Form.Item label="Project"><Select disabled={!!supabaseReconnectTarget} value={supabaseProject} onChange={setSupabaseProject} options={supabaseProjects.map(project => ({ value: project.ref, label: `${project.name} (${project.ref})` }))} /></Form.Item>
        <Form.Item label="后台显示名称"><Input value={supabaseDisplayName} onChange={event => setSupabaseDisplayName(event.target.value)} /></Form.Item>
      </Form>
    </Modal>
  </>;
}
