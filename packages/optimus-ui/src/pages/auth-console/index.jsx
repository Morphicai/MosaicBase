import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Badge, Button, Card, Col, Descriptions, Empty, Form, Input, Modal,
  Row, Select, Space, Statistic, Switch, Table, Tabs, Tag, Tooltip, Typography, message,
} from 'antd';
import { KeyOutlined, LinkOutlined, LockOutlined, PlusOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { authConsoleApi } from '../../apis/auth';

const { Text, Title, Paragraph } = Typography;

const PROVIDERS = [
  { value: 'supabase-jwks', label: 'Supabase · JWKS' },
  { value: 'generic-oidc', label: 'Auth0 / OIDC' },
];

const showResult = (result, fallback) => {
  if (result && result.success) {
    message.success(result.msg || fallback);
    return true;
  }
  message.error((result && result.msg) || '操作失败');
  return false;
};

const configText = (config) => config && Object.keys(config).length ? JSON.stringify(config) : '—';

function CredentialWriter({ credentials, onSaved }) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    const values = await form.validateFields();
    let payload;
    try {
      payload = JSON.parse(values.payload);
    } catch {
      message.error('Secret payload 必须是 JSON 对象');
      return;
    }
    setSaving(true);
    const result = values.rotateRef
      ? await authConsoleApi.rotateCredential(values.rotateRef, payload)
      : await authConsoleApi.createCredential(payload);
    setSaving(false);
    if (showResult(result, values.rotateRef ? 'Credential 已轮换' : 'Credential 已写入')) {
      form.resetFields();
      onSaved();
    }
  };
  return (
    <Card bordered={false} title={<Space><LockOutlined />Write-only Credential</Space>}>
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 16 }}
        message="保存后不可再次查看 Secret"
        description="界面只保留 credentialRef 与版本。不要把 Secret 填到 Connection 的公开配置中。"
      />
      <Form form={form} layout="vertical" onFinish={submit}>
        <Form.Item name="rotateRef" label="轮换已有 Credential（可选）">
          <Select
            allowClear
            placeholder="留空即新建"
            options={credentials.map((item) => ({ value: item.credentialRef, label: item.credentialRef + ' · v' + item.version }))}
          />
        </Form.Item>
        <Form.Item name="payload" label="Secret payload" rules={[{ required: true, message: '请输入 Secret JSON' }]}>
          <Input.TextArea autoComplete="off" rows={5} spellCheck={false} placeholder={'{"clientSecret":"仅本次提交"}'} />
        </Form.Item>
        <Button type="primary" icon={<KeyOutlined />} htmlType="submit" loading={saving}>写入 Credential</Button>
      </Form>
    </Card>
  );
}

function ConnectionWriter({ credentials, onSaved }) {
  const [form] = Form.useForm();
  const [provider, setProvider] = useState('supabase-jwks');
  const [saving, setSaving] = useState(false);
  const oidc = provider === 'generic-oidc';
  const submit = async () => {
    const values = await form.validateFields();
    const publicConfig = oidc
          ? {
          issuer: values.issuer,
          clientId: values.clientId,
          redirectUri: values.redirectUri,
          ...(values.connection ? { connection: values.connection } : {}),
          ...(values.jwksUrl ? { jwksUrl: values.jwksUrl } : {}),
          ...(values.accessTokenAudience ? { accessTokenAudience: values.accessTokenAudience } : {}),
        }
      : { issuer: values.issuer, jwksUrl: values.jwksUrl, audience: values.audience || 'authenticated' };
    setSaving(true);
    const result = await authConsoleApi.createConnection({
      connectionKey: values.connectionKey,
      driverKey: provider,
      credentialRef: values.credentialRef || undefined,
      publicConfig,
    });
    setSaving(false);
    if (showResult(result, 'Connection 已创建')) {
      form.resetFields();
      onSaved();
    }
  };
  return (
    <Card bordered={false} title={<Space><SafetyCertificateOutlined />Provider Connection</Space>}>
      <Paragraph type="secondary">Connection 对应真实的 Auth0 Tenant 或 Supabase Project。公开配置与 Secret 引用分开保存。</Paragraph>
      <Form form={form} layout="vertical" onFinish={submit} initialValues={{ audience: 'authenticated' }}>
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item name="connectionKey" label="Connection key" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{0,63}$/, message: '小写 slug，如 auth0-web' }]}>
              <Input placeholder="supabase-web" />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item label="内置 Provider" required>
              <Select value={provider} onChange={setProvider} options={PROVIDERS} />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name="credentialRef" label="Credential reference（可选）">
          <Select allowClear placeholder="没有 client secret 时可留空" options={credentials.map((item) => ({ value: item.credentialRef, label: item.credentialRef + ' · v' + item.version }))} />
        </Form.Item>
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item name="issuer" label="固定 Issuer" rules={[{ required: true, type: 'url', message: '请输入 URL' }]}>
              <Input placeholder={oidc ? 'https://tenant.us.auth0.com/' : 'https://project.supabase.co/auth/v1'} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item name="jwksUrl" label="JWKS URL" rules={oidc ? [] : [{ required: true, type: 'url', message: 'Supabase 需要 JWKS URL' }]}>
              <Input placeholder="https://…/.well-known/jwks.json" />
            </Form.Item>
          </Col>
        </Row>
        {oidc ? (
          <Row gutter={16}>
            <Col xs={24} md={12}><Form.Item name="clientId" label="Client ID" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col xs={24} md={12}><Form.Item name="redirectUri" label="固定 Callback URL" rules={[{ required: true, type: 'url' }]}><Input placeholder="https://platform.example/api/auth/callback" /></Form.Item></Col>
            <Col xs={24} md={12}><Form.Item name="connection" label="Auth0 Database Connection（可选）" extra="固定使用指定的 Auth0 用户库；终端用户不能覆盖。"><Input placeholder="morphix-e2e-db" /></Form.Item></Col>
            <Col xs={24}><Form.Item name="accessTokenAudience" label="SPA access token audience（可选）" extra="填写后启用严格 audience 的 Auth0 SPA token exchange。"><Input placeholder="https://api.example" /></Form.Item></Col>
          </Row>
        ) : (
          <Form.Item name="audience" label="Audience"><Input placeholder="authenticated" /></Form.Item>
        )}
        <Button type="primary" icon={<PlusOutlined />} htmlType="submit" loading={saving}>创建 Connection</Button>
      </Form>
    </Card>
  );
}

function RealmWriter({ domains, realms, connections, onSaved }) {
  const [realmForm] = Form.useForm();
  const [bindingForm] = Form.useForm();
  const [redirectForm] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const createRealm = async () => {
    const values = await realmForm.validateFields();
    setSaving(true);
    const result = await authConsoleApi.createRealm({
      realmKey: values.realmKey,
      name: values.name,
      identityDomainId: values.identityDomainId,
      ...(values.completionRedirectUri ? { publicConfig: { completionRedirectUri: values.completionRedirectUri } } : {}),
    });
    setSaving(false);
    if (showResult(result, 'Realm 已创建')) { realmForm.resetFields(); onSaved(); }
  };
  const bind = async () => {
    const values = await bindingForm.validateFields();
    setSaving(true);
    const result = await authConsoleApi.bindConnection(values.realmKey, { connectionId: values.connectionId, isDefault: values.isDefault === true });
    setSaving(false);
    if (showResult(result, 'Connection 已绑定')) { bindingForm.resetFields(); onSaved(); }
  };
  const updateCompletionRedirect = async () => {
    const values = await redirectForm.validateFields();
    setSaving(true);
    const result = await authConsoleApi.updateRealm(values.realmKey, {
      publicConfig: { completionRedirectUri: values.completionRedirectUri },
    });
    setSaving(false);
    if (showResult(result, '完成跳转地址已保存')) { redirectForm.resetFields(); onSaved(); }
  };
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24}>
        <Card bordered={false} title="登录完成后跳转" size="small">
          <Paragraph type="secondary">OIDC callback 固定回到平台 API；认证完成后再跳转这里。生产环境请使用 HTTPS，浏览器请求不能覆盖此地址。</Paragraph>
          <Form form={redirectForm} layout="inline" onFinish={updateCompletionRedirect}>
            <Form.Item name="realmKey" rules={[{ required: true, message: '请选择 Realm' }]}>
              <Select style={{ minWidth: 220 }} placeholder="选择 Realm" options={realms.map((item) => ({ value: item.realmKey, label: item.name + ' (' + item.realmKey + ')' }))} />
            </Form.Item>
            <Form.Item name="completionRedirectUri" rules={[{ required: true, type: 'url', message: '请输入有效 URL' }]}>
              <Input style={{ minWidth: 320 }} placeholder="https://portal.example/" />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={saving}>保存跳转地址</Button>
          </Form>
        </Card>
      </Col>
      <Col xs={24} lg={12}>
        <Card bordered={false} title="Auth Realm" style={{ height: '100%' }}>
          <Form form={realmForm} layout="vertical" onFinish={createRealm}>
            <Form.Item name="realmKey" label="Realm key" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{0,63}$/ }]}><Input placeholder="shop-web" /></Form.Item>
            <Form.Item name="name" label="显示名称" rules={[{ required: true }]}><Input placeholder="Shop Web" /></Form.Item>
            <Form.Item name="identityDomainId" label="Identity Domain" rules={[{ required: true }]}>
              <Select options={domains.map((item) => ({ value: String(item.identityDomainId), label: item.name + ' (' + item.domainKey + ')' }))} />
            </Form.Item>
            <Form.Item name="completionRedirectUri" label="登录完成后跳转（可选）" rules={[{ type: 'url', message: '请输入有效 URL' }]}>
              <Input placeholder="https://portal.example/" />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={saving}>创建 Realm</Button>
          </Form>
        </Card>
      </Col>
      <Col xs={24} lg={12}>
        <Card bordered={false} title={<Space><LinkOutlined />绑定 Provider 入口</Space>} style={{ height: '100%' }}>
          <Form form={bindingForm} layout="vertical" onFinish={bind}>
            <Form.Item name="realmKey" label="Realm" rules={[{ required: true }]}>
              <Select options={realms.map((item) => ({ value: item.realmKey, label: item.name + ' (' + item.realmKey + ')' }))} />
            </Form.Item>
            <Form.Item name="connectionId" label="Connection" rules={[{ required: true }]}>
              <Select options={connections.filter((item) => item.enabled).map((item) => ({ value: String(item.connectionId), label: item.connectionKey + ' · ' + item.driverKey }))} />
            </Form.Item>
            <Form.Item name="isDefault" valuePropName="checked"><Switch checkedChildren="默认" unCheckedChildren="非默认" /></Form.Item>
            <Button type="primary" htmlType="submit" loading={saving}>绑定 Connection</Button>
          </Form>
        </Card>
      </Col>
    </Row>
  );
}

export default function AuthConsole() {
  const [summary, setSummary] = useState({ identityDomains: [], realms: [], connections: [], bindings: [] });
  const [credentials, setCredentials] = useState([]);
  const [readiness, setReadiness] = useState(null);
  const [loading, setLoading] = useState(true);
  const [changing, setChanging] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    const result = await Promise.all([authConsoleApi.summary(), authConsoleApi.credentials(), authConsoleApi.readiness()]);
    if (result[0].success) setSummary(result[0].data || {});
    if (result[1].success) setCredentials(result[1].data || []);
    if (result[2].success) setReadiness(result[2].data);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  const bindings = useMemo(() => (summary.bindings || []).reduce((all, item) => {
    const next = { ...all };
    next[item.realmId] = [...(next[item.realmId] || []), item];
    return next;
  }, {}), [summary.bindings]);
  const toggle = (connection) => {
    const enabled = !connection.enabled;
    Modal.confirm({
      title: enabled ? '启用 Connection' : '停用 Connection',
      content: enabled ? '启用后 Realm 可以再次使用它。' : '停用会立刻阻断并撤销该 Connection 的 C 端 session。',
      okText: enabled ? '启用' : '停用并撤销',
      okButtonProps: enabled ? undefined : { danger: true },
      onOk: async () => {
        setChanging(connection.connectionKey);
        const result = await authConsoleApi.setConnectionStatus(connection.connectionKey, enabled);
        setChanging('');
        if (showResult(result, '状态已更新')) load();
      },
    });
  };
  const columns = [
    { title: 'Connection', dataIndex: 'connectionKey', render: (value) => <Text code>{value}</Text> },
    { title: 'Provider', dataIndex: 'driverKey', render: (value) => <Tag color={value === 'supabase-jwks' ? 'cyan' : 'purple'}>{value}</Tag> },
    { title: 'Credential', render: (_, item) => item.credentialRef ? <Tag color="gold" icon={<LockOutlined />}>{item.credentialRef + ' · v' + item.credentialVersion}</Tag> : <Text type="secondary">未绑定</Text> },
    { title: '公开配置', dataIndex: 'publicConfig', render: (value) => <Tooltip title={configText(value)}><Text ellipsis style={{ maxWidth: 220, display: 'inline-block' }}>{configText(value)}</Text></Tooltip> },
    { title: '状态', dataIndex: 'enabled', render: (value) => <Badge status={value ? 'success' : 'default'} text={value ? '已启用' : '已停用'} /> },
    { title: '操作', render: (_, item) => <Button size="small" danger={item.enabled} loading={changing === item.connectionKey} onClick={() => toggle(item)}>{item.enabled ? '停用' : '启用'}</Button> },
  ];
  return (
    <div style={{ maxWidth: 1440, margin: '0 auto', padding: 'clamp(16px, 3vw, 32px)' }}>
      <Space direction="vertical" size={4} style={{ marginBottom: 24 }}>
        <Title level={2} style={{ margin: 0 }}>身份认证控制台</Title>
        <Paragraph type="secondary" style={{ margin: 0 }}>先理解 Realm 与 Connection 的关系，再写入 Auth0 或 Supabase 的真实配置。Secret 保存后不可显示。</Paragraph>
      </Space>
      {readiness && <Alert showIcon style={{ marginBottom: 20 }} type={readiness.productionReady ? 'success' : 'warning'} message={readiness.databaseProvider + ' · ' + readiness.cacheProvider + ' · ' + readiness.mode} description={readiness.message} />}
      <Row gutter={[16, 16]} style={{ marginBottom: 20 }}>
        <Col xs={24} md={8}><Card bordered={false}><Statistic title="Identity Domains" value={(summary.identityDomains || []).length} /></Card></Col>
        <Col xs={24} md={8}><Card bordered={false}><Statistic title="Auth Realms" value={(summary.realms || []).length} /></Card></Col>
        <Col xs={24} md={8}><Card bordered={false}><Statistic title="Enabled Connections" value={(summary.connections || []).filter((item) => item.enabled).length} suffix={'/ ' + (summary.connections || []).length} /></Card></Col>
      </Row>
      <Card bordered={false} title="Realm → Connection 拓扑" extra={<Button onClick={load} loading={loading}>刷新</Button>} style={{ marginBottom: 20 }}>
        {(summary.realms || []).length ? <Row gutter={[16, 16]}>{summary.realms.map((realm) => (
          <Col xs={24} lg={12} key={realm.realmId}><Card size="small" title={<Space><Text strong>{realm.name}</Text><Text code>{realm.realmKey}</Text></Space>}>
            {(bindings[realm.realmId] || []).length ? <Space direction="vertical" size={6} style={{ width: '100%' }}>{(bindings[realm.realmId] || []).map((binding) => (
              <div key={binding.realmConnectionId} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <Space><LinkOutlined /><Text code>{binding.connection?.connectionKey || binding.connectionId}</Text><Tag color={binding.connection?.driverKey === 'supabase-jwks' ? 'cyan' : 'purple'}>{binding.connection?.driverKey || 'unknown'}</Tag>{binding.isDefault && <Tag color="blue">默认</Tag>}</Space>
                <Badge status={binding.enabled && binding.connection?.enabled ? 'success' : 'default'} text={binding.enabled && binding.connection?.enabled ? '可用' : '不可用'} />
              </div>
            ))}</Space> : <Text type="secondary">尚未绑定 Provider Connection</Text>}
          </Card></Col>
        ))}</Row> : <Empty description="先创建 Realm，再绑定 Auth0 或 Supabase Connection" />}
      </Card>
      <Card bordered={false} title="Connections" style={{ marginBottom: 20 }}><Table rowKey="connectionId" columns={columns} dataSource={summary.connections || []} loading={loading} pagination={false} /></Card>
      <Tabs items={[
        { key: 'credential', label: '1. Credential', children: <CredentialWriter credentials={credentials} onSaved={load} /> },
        { key: 'connection', label: '2. Connection', children: <ConnectionWriter credentials={credentials} onSaved={load} /> },
        { key: 'realm', label: '3. Realm 与绑定', children: <RealmWriter domains={summary.identityDomains || []} realms={summary.realms || []} connections={summary.connections || []} onSaved={load} /> },
      ]} />
    </div>
  );
}
