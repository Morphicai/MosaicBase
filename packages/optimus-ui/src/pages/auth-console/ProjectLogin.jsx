import { useEffect, useState } from 'react';
import { Alert, Drawer, Form, Input, Select, Space, Table, Tag, Typography, message } from 'antd';
import PermButton from '../../shared/components/PermButton';
import { authConsoleApi } from '../../apis/auth';
import PublishDrawer from './PublishDrawer';
import { methodLabel, reasonText } from './source-model';
import { requireSuccess } from './useAuthTrial';

const { Title, Text } = Typography;
export default function ProjectLogin({ summary, integrations, onSaved }) {
  const [realmKey, setRealmKey] = useState(null);
  const [publishing, setPublishing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState({ methods: [], loading: false, error: null });
  const [form] = Form.useForm();
  const realm = summary.realms.find(item => item.realmKey === realmKey) || summary.realms[0];
  const selectedRealmKey = realm?.realmKey;
  const connections = summary.connections;
  const bindings = summary.bindings.filter(item => String(item.realmId) === String(realm?.realmId));
  const sourceName = connection => integrations.find(item => String(item.integrationId) === String(connection.integrationId))?.displayName || methodLabel(connection);
  const currentBinding = connection => bindings.find(item => String(item.connectionId) === String(connection.connectionId));
  useEffect(() => {
    let active = true;
    setPreview({ methods: [], loading: !!selectedRealmKey, error: null });
    if (selectedRealmKey) void authConsoleApi.publicConfig(selectedRealmKey).then(result => {
      const config = requireSuccess(result);
      if (active) setPreview({ methods: config.methods, loading: false, error: null });
    }).catch(error => {
      if (active) setPreview({ methods: [], loading: false, error: error.message });
    });
    return () => { active = false; };
  }, [selectedRealmKey, summary]); // publication writes refresh summary and public methods together
  const perform = async operation => {
    try { requireSuccess(await operation()); await onSaved(); }
    catch (error) { message.error(error.message); }
  };
  const saveProject = async () => {
    try {
      const values = await form.validateFields();
      const publicConfig = values.completionRedirectUri ? { completionRedirectUri: values.completionRedirectUri } : {};
      if (editing) requireSuccess(await authConsoleApi.updateRealm(realm.realmKey, { publicConfig }));
      else {
        const data = requireSuccess(await authConsoleApi.createRealm({ realmKey: 'project-' + crypto.randomUUID().slice(0, 8), name: values.name, identityDomainId: values.identityDomainId, publicConfig }));
        setRealmKey(data.realmKey);
      }
      setCreating(false); setEditing(false); await onSaved(); message.success('项目认证入口已保存');
    } catch (error) { if (!error.errorFields) message.error(error.message); }
  };
  useEffect(() => {
    if (creating) form.setFieldsValue({ name: '', identityDomainId: String(summary.identityDomains[0]?.identityDomainId || ''), completionRedirectUri: '' });
    if (editing) form.setFieldsValue({ completionRedirectUri: realm?.publicConfig?.completionRedirectUri || '' });
  }, [creating, editing]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    <div className="auth-section-toolbar"><div><Title level={4} style={{ margin: 0 }}>项目登录</Title><Text type="secondary">复用已配置方式，为每个项目设置展示名称和顺序。</Text></div>
      <Space><PermButton code="platform:auth:write" what="新建项目认证入口" onClick={() => setCreating(true)}>新建项目入口</PermButton>
        {realm && <PermButton code="platform:auth:write" what="编辑项目回跳" onClick={() => setEditing(true)}>设置登录回跳</PermButton>}</Space></div>
    {realm && <div className="auth-project-selector"><Select aria-label="当前项目" style={{ minWidth: 260 }} value={realm.realmKey} onChange={setRealmKey}
      options={summary.realms.map(item => ({ value: item.realmKey, label: item.name }))} />
      <Text type="secondary">用户目录：{summary.identityDomains.find(item => String(item.identityDomainId) === String(realm.identityDomainId))?.name}</Text>
      <Text type="secondary">SDK 项目标识：<Text copyable>{realm.realmKey}</Text></Text></div>}
    {realm && !realm.publicConfig?.completionRedirectUri && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="项目尚未设置登录返回地址"
      description="第三方登录成功后将返回认证服务根路径。C 端独立部署时，请点击“设置登录回跳”填写项目的业务返回地址；供应商允许回调仍使用平台 /api/auth/callback。" />}
    <Alert type="info" showIcon message="接入来源并检查配置后，发布给项目"
      description="项目发布不重复保存供应商凭据。多条同类登录路径可同时使用；排序只决定展示顺序，试登录由开发者按需执行。" style={{ marginBottom: 24 }} />
    <Table rowKey="connectionKey" pagination={false} dataSource={connections} scroll={{ x: 1040 }} columns={[
      { title: '登录方式', render: (_, connection) => <Space direction="vertical" size={2}><Text strong>{methodLabel(connection)}</Text>
        <Text type="secondary" copyable>{connection.connectionKey}</Text></Space> },
      { title: '认证来源', render: (_, connection) => sourceName(connection) },
      { title: '项目发布', render: (_, connection) => <Tag color={currentBinding(connection)?.enabled ? 'green' : undefined}>{currentBinding(connection)?.enabled ? '已发布' : '未发布'}</Tag> },
      { title: '连接配置', render: (_, connection) => connection.check?.configuration === 'passed' ? '配置已通过' : <Text type="secondary">{reasonText(connection.check?.reasonCode)}</Text> },
      { title: '试登录（可选）', render: (_, connection) => connection.check?.signIn === 'passed' ? '已验证' : connection.check?.signIn === 'pending' ? '尚未试登录' : '未通过' },
      { title: '前台名称', render: (_, connection) => currentBinding(connection)?.bindingConfig?.displayName || '发布时设置' },
      { title: '顺序', render: (_, connection) => currentBinding(connection)?.displayOrder ?? '—' },
      { title: '操作', render: (_, connection) => <Space>
        <PermButton code="platform:auth:write" what="发布或调整登录展示" size="small" disabled={!realm || !connection.enabled}
          onClick={() => setPublishing(connection)}>{currentBinding(connection)?.enabled ? '调整展示' : '发布到项目'}</PermButton>
        {currentBinding(connection)?.enabled && <PermButton code="platform:auth:write" what="取消项目发布" size="small"
          onClick={() => perform(() => authConsoleApi.updateBinding(realm.realmKey, connection.connectionKey, { enabled: false, sessionAction: 'pause' }))}>取消发布</PermButton>}
      </Space> },
    ]} locale={{ emptyText: '尚无可配置的登录路径，请先在“认证来源”接入一种方式。' }} />
    <section className="auth-login-preview" style={{ marginTop: 24 }} aria-label="项目登录按钮预览">
      <Text type="secondary">此项目的有效登录按钮</Text>
      {preview.loading && <div><Text type="secondary">正在读取项目公开登录配置…</Text></div>}
      {preview.error && <Alert type="error" showIcon message="读取登录预览失败" description={preview.error} />}
      <div className="auth-preview-buttons">{preview.methods.map(method =>
        <span key={method.connectionKey} className="auth-preview-button">{method.displayName}</span>
      )}</div>
    </section>
    <PublishDrawer connection={publishing ? summary.connections.find(item => item.connectionKey === publishing.connectionKey) || publishing : null}
      summary={summary} sourceName={publishing ? sourceName(publishing) : ''} realmKey={realm?.realmKey} onPublished={setRealmKey} onClose={() => setPublishing(null)} onSaved={onSaved} />
    <Drawer title={editing ? '设置登录回跳' : '新建项目认证入口'} open={creating || editing} onClose={() => { setCreating(false); setEditing(false); }} width="min(480px, 100vw)"
      footer={<PermButton code="platform:auth:write" what="保存项目认证入口" type="primary" onClick={saveProject}>保存</PermButton>}>
      <Form form={form} layout="vertical">
        {!editing && <><Form.Item name="name" label="项目名称" rules={[{ required: true, whitespace: true, max: 100 }]}><Input /></Form.Item>
          <Form.Item name="identityDomainId" label="用户目录" extra="选择相同目录的项目共享账号归属；选择不同目录则分别归属。保存后不重定义已有账号范围。" rules={[{ required: true }]}>
            <Select options={summary.identityDomains.map(item => ({ value: String(item.identityDomainId), label: item.name }))} /></Form.Item></>}
        <Form.Item name="completionRedirectUri" label="登录完成后返回地址" rules={[{ required: editing }, { type: 'url' }]} extra="例如 http://localhost:8086/auth/callback；需符合此项目已配置的回跳策略。"><Input placeholder="填写当前项目的实际地址" /></Form.Item>
      </Form>
    </Drawer>
  </>;
}
