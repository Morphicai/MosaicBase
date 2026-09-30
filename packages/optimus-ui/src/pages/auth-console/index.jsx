import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Badge, Button, Card, Col, Collapse, Descriptions, Drawer, Empty, Form, Input, Modal,
  Row, Select, Space, Statistic, Switch, Table, Tabs, Tag, Tooltip, Typography, InputNumber, message,
} from 'antd';
import { ExperimentOutlined, InboxOutlined, KeyOutlined, LinkOutlined, LockOutlined, PlusOutlined, RocketOutlined, RollbackOutlined, SafetyCertificateOutlined, ToolOutlined } from '@ant-design/icons';
import { authConsoleApi } from '../../apis/auth';
import { bindingReadiness, connectionEditPayload, connectionEditorKind, connectionMethodLabel } from './connection-editor-config';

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
const driverLabel = (driverKey) => driverKey === 'local-password' ? '用户名密码（内置）' : driverKey;
const driverColor = (driverKey) => driverKey === 'supabase-jwks' ? 'cyan' : driverKey === 'local-password' ? 'blue' : 'purple';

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
    <div>
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 16 }}
        message="仅高级运维使用：保存后不可再次查看 Secret"
        description="日常接入请使用“接入供应商”向导。此入口仅用于迁移、排障或尚无专属表单的 Provider；界面只保留 credentialRef 与版本。"
      />
      <Form form={form} layout="vertical" onFinish={submit}>
        <Form.Item name="rotateRef" label="轮换已有 Credential（可选）">
          <Select
            allowClear
            placeholder="留空即新建"
            options={credentials.map((item) => ({ value: item.credentialRef, label: item.credentialRef + ' · v' + item.version }))}
          />
        </Form.Item>
        <Form.Item name="payload" label="原始 Secret JSON" extra="例如 {&quot;clientSecret&quot;:&quot;...&quot;}；不要填写浏览器 Publishable Key 或用户密码。" rules={[{ required: true, message: '请输入 Secret JSON' }]}>
          <Input.TextArea autoComplete="off" rows={5} spellCheck={false} placeholder={'{"clientSecret":"仅本次提交"}'} />
        </Form.Item>
        <Button type="primary" icon={<KeyOutlined />} htmlType="submit" loading={saving}>写入原始 Credential</Button>
      </Form>
    </div>
  );
}

function ConnectionWriter({ credentials, onSaved }) {
  const [form] = Form.useForm();
  const [provider, setProvider] = useState('supabase-jwks');
  const [oidcMethodKind, setOidcMethodKind] = useState('unclassified');
  const [saving, setSaving] = useState(false);
  const oidc = provider === 'generic-oidc';
  const submit = async () => {
    const values = await form.validateFields();
    const publicConfig = oidc
          ? oidcMethodKind === 'google' ? {
          issuer: values.issuer,
          clientId: values.clientId,
          redirectUri: values.redirectUri,
          connection: 'google-oauth2',
          scope: 'openid profile email',
        } : {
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
      ...(oidc && oidcMethodKind === 'google' ? { methodKind: 'google' } : {}),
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
    <div>
      <Paragraph type="secondary">仅高级运维使用。Connection 对应真实的 Auth0 Tenant 或 Supabase Project；正常接入请由“接入供应商”向导生成。</Paragraph>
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
        <Form.Item name="credentialRef" label={oidc && oidcMethodKind === 'google' ? 'Credential reference（必填）' : 'Credential reference（可选）'} rules={oidc && oidcMethodKind === 'google' ? [{ required: true, message: 'Auth0 Google 需要 Client Secret 引用' }] : []}>
          <Select allowClear placeholder="没有 client secret 时可留空" options={credentials.map((item) => ({ value: item.credentialRef, label: item.credentialRef + ' · v' + item.version }))} />
        </Form.Item>
        {oidc && <Form.Item label="面向用户的登录方式"><Select value={oidcMethodKind} onChange={setOidcMethodKind} options={[{ value: 'unclassified', label: '通用 OIDC（不公开为 Google）' }, { value: 'google', label: 'Auth0 Google Social' }]} /></Form.Item>}
        {oidc && oidcMethodKind === 'google' && <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="Auth0 Google Social 证明需要单独验收" description="仅固定 google-oauth2 Connection 可输出 Google 原始 subject；邮箱自动关联还须 Identity Domain 显式信任该来源。" />}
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
            {oidcMethodKind !== 'google' && <Col xs={24} md={12}><Form.Item name="connection" label="Auth0 Database Connection（可选）" extra="固定使用指定的 Auth0 用户库；终端用户不能覆盖。"><Input placeholder="morphix-e2e-db" /></Form.Item></Col>}
            {oidcMethodKind !== 'google' && <Col xs={24}><Form.Item name="accessTokenAudience" label="SPA access token audience（可选）" extra="填写后启用严格 audience 的 Auth0 SPA token exchange。"><Input placeholder="https://api.example" /></Form.Item></Col>}
          </Row>
        ) : (
          <Form.Item name="audience" label="Audience"><Input placeholder="authenticated" /></Form.Item>
        )}
        <Button type="primary" icon={<PlusOutlined />} htmlType="submit" loading={saving}>创建 Connection</Button>
      </Form>
    </div>
  );
}

/** Provider-aware editor: public config is replace-only; a supplied Secret rotates its existing write-only reference. */
function ConnectionEditor({ connection, onClose, onSaved }) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const kind = connectionEditorKind(connection);
  const isGoogle = kind === 'direct-google';
  const isAuth0Google = kind === 'auth0-google';
  const isAuth0 = kind === 'oidc' || isAuth0Google;
  const isSupabase = kind === 'supabase';
  const isLocalPassword = kind === 'password';
  useEffect(() => {
    if (!connection) return;
    form.resetFields();
    const config = connection.publicConfig || {};
    form.setFieldsValue(isLocalPassword ? { allowUsername: (config.loginIdentifiers || []).includes('username'), allowEmail: (config.loginIdentifiers || []).includes('email'), allowPhone: (config.loginIdentifiers || []).includes('phone'), registrationEnabled: config.registrationEnabled !== false, minimumPasswordLength: config.password?.minimumLength || 8, maximumPasswordLength: config.password?.maximumLength || 128 } : { ...config });
  }, [connection, form, isLocalPassword]);
  const submit = async () => {
    if (!connection) return;
    const values = await form.validateFields();
    setSaving(true);
    const result = await authConsoleApi.updateConnectionConfiguration(connection.connectionKey, connectionEditPayload(connection, values));
    setSaving(false);
    if (showResult(result, values.clientSecret ? '配置已保存，Client Secret 已轮换' : '公开配置已保存')) {
      onSaved();
      onClose();
    }
  };
  return (
    <Drawer
      title={connection ? '编辑 Connection：' + connection.connectionKey : '编辑 Connection'}
      width={560}
      open={!!connection}
      onClose={onClose}
      destroyOnClose
    >
      {connection && <>
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 20 }}
          message="Connection key、Driver 与 Realm 绑定保持不变"
          description="保存会替换完整公开运行配置。Secret 留空表示保持当前版本；填写新 Client Secret 会轮换 write-only Credential，之后不能查看。"
        />
        {isAuth0 && <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 20 }}
          message="仅使用 Regular Web Application 凭据"
          description="不要填 Auth0 Management API / Machine-to-Machine Application 的 Client ID 或 Secret。"
        />}
        {isGoogle && <Alert type="info" showIcon style={{ marginBottom: 20 }} message="Google 直连" description="Google Issuer 与 Discovery 由平台固定。Callback 必须以 /api/auth/callback 结尾，并与 Google Cloud 的授权重定向 URI 完全一致。" />}
        {isAuth0Google && <Alert type="info" showIcon style={{ marginBottom: 20 }} message="Auth0 Google Social" description="上游 Connection 固定为 google-oauth2。这里填写 Auth0 Regular Web Application 的 Client ID/Secret；Google Cloud 的 OAuth Client 配置在 Auth0 Social Connection 中。" />}
        {isLocalPassword && <Alert type="info" showIcon style={{ marginBottom: 20 }} message="仅修改公开用户名密码 Policy" description="保存后会影响此 Connection 的登录表单与注册规则。平台仍强制 bcrypt 哈希、最短 8 位、最多 128 位、限流与反枚举；忘记密码在未配置验证投递通道前保持关闭。" />}
        <Form form={form} layout="vertical" onFinish={submit}>
          {isGoogle && <>
            <Form.Item name="clientId" label="Google OAuth Client ID" rules={[{ required: true }]}><Input /></Form.Item>
            <Form.Item name="redirectUri" label="平台 Callback URL" rules={[{ required: true }, { type: 'url' }]}><Input placeholder="https://api.example.com/api/auth/callback" /></Form.Item>
            <Form.Item name="clientSecret" label="新的 Google Client Secret（可选）"><Input.Password autoComplete="new-password" placeholder="留空则保留当前版本" /></Form.Item>
          </>}
          {isAuth0 && <>
            <Form.Item name="issuer" label="Auth0 Issuer" extra="完整 Tenant URL，必须含 https://。" rules={[{ required: true, message: '请输入 Auth0 Issuer' }, { type: 'url', message: '请输入完整 URL，例如 https://tenant.us.auth0.com/' }]}>
              <Input placeholder="https://tenant.us.auth0.com/" />
            </Form.Item>
            <Form.Item name="clientId" label="登录 Application Client ID" extra="Auth0 Dashboard → Applications → Regular Web Application。" rules={[{ required: true, message: '请输入登录 Application Client ID' }]}>
              <Input />
            </Form.Item>
            <Form.Item name="redirectUri" label="Callback URL" extra="必须与 Auth0 Allowed Callback URLs 完全一致。" rules={[{ required: true, message: '请输入 Callback URL' }, { type: 'url', message: '请输入完整 Callback URL' }]}>
              <Input placeholder="http://localhost:8084/api/auth/callback" />
            </Form.Item>
            {!isAuth0Google && <Form.Item name="connection" label="Auth0 数据库连接名（可选）" extra="留空由 Auth0 Application 的登录策略决定。"><Input placeholder="morphix-e2e-db" /></Form.Item>}
            <Form.Item name="accessTokenAudience" label="Access Token Audience（可选）" rules={[{ type: 'url', message: '请输入完整 Audience URL' }]}><Input placeholder="https://api.example.com" /></Form.Item>
            <Form.Item name="clientSecret" label="新的 Auth0 Application Client Secret（可选）" extra="留空保持当前 Credential。填写后会创建新版本，不可回看。"><Input.Password autoComplete="new-password" placeholder="仅在需要轮换时填写" /></Form.Item>
          </>}
          {isSupabase && <>
            <Form.Item name="issuer" label="Supabase Issuer" rules={[{ required: true }, { type: 'url', message: '请输入完整 Issuer URL' }]}><Input placeholder="https://project.supabase.co/auth/v1" /></Form.Item>
            <Form.Item name="jwksUrl" label="JWKS URL" rules={[{ required: true }, { type: 'url', message: '请输入完整 JWKS URL' }]}><Input placeholder="https://project.supabase.co/auth/v1/.well-known/jwks.json" /></Form.Item>
            <Form.Item name="audience" label="Audience" rules={[{ required: true }]}><Input placeholder="authenticated" /></Form.Item>
          </>}
          {isLocalPassword && <>
            <Row gutter={16}><Col xs={24} md={8}><Form.Item name="allowUsername" label="允许用户名登录" valuePropName="checked"><Switch checkedChildren="允许" unCheckedChildren="关闭" /></Form.Item></Col><Col xs={24} md={8}><Form.Item name="allowEmail" label="允许邮箱登录" valuePropName="checked"><Switch checkedChildren="允许" unCheckedChildren="关闭" /></Form.Item></Col><Col xs={24} md={8}><Form.Item name="allowPhone" label="允许手机号登录" valuePropName="checked"><Switch checkedChildren="允许" unCheckedChildren="关闭" /></Form.Item></Col></Row>
            <Row gutter={16}><Col xs={24} md={12}><Form.Item name="minimumPasswordLength" label="最小密码长度" rules={[{ required: true, message: '请输入最小长度' }]}><InputNumber style={{ width: '100%' }} min={8} max={128} /></Form.Item></Col><Col xs={24} md={12}><Form.Item name="maximumPasswordLength" label="最大密码长度" rules={[{ required: true, message: '请输入最大长度' }]}><InputNumber style={{ width: '100%' }} min={8} max={128} /></Form.Item></Col></Row>
            <Form.Item name="registrationEnabled" label="开放新用户注册" valuePropName="checked"><Switch checkedChildren="开放" unCheckedChildren="关闭" /></Form.Item>
          </>}
          <Button type="primary" htmlType="submit" loading={saving}>保存 Connection 配置</Button>
        </Form>
      </>}
    </Drawer>
  );
}

function RealmWriter({ domains, realms, connections, bindings, onSaved }) {
  const [domainForm] = Form.useForm();
  const [policyForm] = Form.useForm();
  const [phoneForm] = Form.useForm();
  const [realmForm] = Form.useForm();
  const [bindingForm] = Form.useForm();
  const [bindingUpdateForm] = Form.useForm();
  const [redirectForm] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const trustedSources = Form.useWatch('trustedEmailSources', policyForm) || [];
  const bindingRealmKey = Form.useWatch('realmKey', bindingUpdateForm);
  const bindingRealm = realms.find((item) => item.realmKey === bindingRealmKey);
  const boundConnections = bindings.filter((item) => String(item.realmId) === String(bindingRealm?.realmId) && item.connection);
  const createDomain = async () => {
    const values = await domainForm.validateFields();
    setSaving(true);
    const result = await authConsoleApi.createIdentityDomain({ domainKey: values.domainKey, name: values.name });
    setSaving(false);
    if (showResult(result, 'Identity Domain 已创建')) { domainForm.resetFields(); onSaved(); }
  };
  const selectPolicyDomain = (domainKey) => {
    const policy = domains.find((item) => item.domainKey === domainKey)?.linkPolicy || {};
    policyForm.setFieldsValue({ domainKey, trustedEmailSources: policy.trustedEmailSources || ['google-id-token'],
      autoLinkEmailSources: policy.autoLinkEmailSources || [], unverifiedEmailAction: policy.unverifiedEmailAction || 'pending' });
  };
  const saveDomainPolicy = async () => {
    const values = await policyForm.validateFields();
    setSaving(true);
    const result = await authConsoleApi.updateIdentityDomainLinkPolicy(values.domainKey, {
      version: 1, trustedEmailSources: values.trustedEmailSources || [],
      autoLinkEmailSources: values.autoLinkEmailSources || [], unverifiedEmailAction: values.unverifiedEmailAction,
    });
    setSaving(false);
    if (showResult(result, '账号关联策略已保存')) onSaved();
  };
  const savePhoneMode = async () => {
    const values = await phoneForm.validateFields();
    setSaving(true);
    const result = await authConsoleApi.updateRealm(values.realmKey, { publicConfig: {
      phoneLoginMode: values.phoneLoginMode,
      ...(values.phoneRecoveryConnectionKey ? { phoneRecoveryConnectionKey: values.phoneRecoveryConnectionKey } : {}),
    } });
    setSaving(false);
    if (showResult(result, '手机入口策略已保存')) onSaved();
  };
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
    const result = await authConsoleApi.bindConnection(values.realmKey, { connectionId: values.connectionId, isDefault: values.isDefault === true, displayOrder: values.displayOrder ?? 0 });
    setSaving(false);
    if (showResult(result, 'Connection 已绑定')) { bindingForm.resetFields(); onSaved(); }
  };
  const updateBinding = async () => {
    const values = await bindingUpdateForm.validateFields();
    setSaving(true);
    const result = await authConsoleApi.updateBinding(values.realmKey, values.connectionKey, {
      enabled: values.enabled === true, isDefault: values.isDefault === true, displayOrder: values.displayOrder ?? 0,
    });
    setSaving(false);
    if (showResult(result, 'Realm 登录方式已更新')) onSaved();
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
        <Alert type="info" showIcon message="默认 C端认证入口会自动承接日常 Provider 接入" description="只有为独立 App、独立用户目录或特殊会话策略建边界时，才在这里新增 Realm。" />
      </Col>
      <Col xs={24} lg={12}>
        <Card bordered={false} title="新增用户目录（Identity Domain）" style={{ height: '100%' }}>
          <Paragraph type="secondary">多个 Realm 选择同一个目录时共享账号和已验证标识归属；选择不同目录时分别维护账号。</Paragraph>
          <Form form={domainForm} layout="vertical" onFinish={createDomain}>
            <Form.Item name="domainKey" label="Domain key" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{0,63}$/ }]}><Input placeholder="project-users" /></Form.Item>
            <Form.Item name="name" label="显示名称" rules={[{ required: true, max: 100 }]}><Input placeholder="项目用户目录" /></Form.Item>
            <Button type="primary" htmlType="submit" loading={saving}>创建用户目录</Button>
          </Form>
        </Card>
      </Col>
      <Col xs={24} lg={12}>
        <Card bordered={false} title="现有用户目录" style={{ height: '100%' }}>
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            {domains.map((item) => <div key={item.identityDomainId}><Text strong>{item.name}</Text> <Text code>{item.domainKey}</Text></div>)}
          </Space>
        </Card>
      </Col>
      <Col xs={24} lg={12}>
        <Card bordered={false} title="身份域邮箱关联策略" style={{ height: '100%' }}>
          <Paragraph type="secondary">同邮箱只产生候选。自动关联仅接受选定来源，且已有账号带独立密码凭据时仍要求重新认证。</Paragraph>
          <Form form={policyForm} layout="vertical" onFinish={saveDomainPolicy} initialValues={{ trustedEmailSources: ['google-id-token'], autoLinkEmailSources: [], unverifiedEmailAction: 'pending' }}>
            <Form.Item name="domainKey" label="Identity Domain" rules={[{ required: true }]}><Select options={domains.map((item) => ({ value: item.domainKey, label: item.name + ' (' + item.domainKey + ')' }))} onChange={selectPolicyDomain} /></Form.Item>
            <Form.Item name="trustedEmailSources" label="可信邮箱证明来源" extra="只有部署且经过回调验收的 Adapter 才可能真正产生证明。"><Select mode="tags" options={[{ value: 'google-id-token', label: 'Google ID Token' }, { value: 'auth0-google-social', label: 'Auth0 Google Social' }]} /></Form.Item>
            <Form.Item name="autoLinkEmailSources" label="允许自动关联的来源" extra="只可从可信来源中选择；空列表代表必须主动绑定。"><Select mode="multiple" options={trustedSources.map((value) => ({ value, label: value }))} /></Form.Item>
            <Form.Item name="unverifiedEmailAction" label="缺少邮箱证明时" rules={[{ required: true }]}><Select options={[{ value: 'pending', label: '待补验证，不签发新会话' }, { value: 'independent', label: '创建独立账号，不绑定邮箱' }]} /></Form.Item>
            <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="邮箱可能换主" description="启用自动关联后，两个来源都需有可信证明；敏感或带独立密码的旧账号仍须用旧凭据重新认证。" />
            <Button type="primary" htmlType="submit" loading={saving}>保存 Domain 策略</Button>
          </Form>
        </Card>
      </Col>
      <Col xs={24} lg={12}>
        <Card bordered={false} title="Realm 手机入口策略" style={{ height: '100%' }}>
          <Paragraph type="secondary">手机号可以关闭、可选或设为首选；未验收短信投递时公开配置不会展示手机登录。</Paragraph>
          <Form form={phoneForm} layout="vertical" onFinish={savePhoneMode} initialValues={{ phoneLoginMode: 'disabled' }}>
            <Form.Item name="realmKey" label="Realm" rules={[{ required: true }]}><Select options={realms.map((item) => ({ value: item.realmKey, label: item.name + ' (' + item.realmKey + ')' }))} onChange={(key) => {
              const config = realms.find((item) => item.realmKey === key)?.publicConfig || {};
              phoneForm.setFieldsValue({ phoneLoginMode: config.phoneLoginMode || 'disabled', phoneRecoveryConnectionKey: config.phoneRecoveryConnectionKey });
            }} /></Form.Item>
            <Form.Item name="phoneLoginMode" label="手机登录模式"><Select options={[{ value: 'disabled', label: '关闭' }, { value: 'optional', label: '可选' }, { value: 'preferred', label: '首选（需独立恢复方式）' }]} /></Form.Item>
            <Form.Item name="phoneRecoveryConnectionKey" label="独立恢复 Connection" extra="首选模式必须指定 Google 或密码等独立于手机号的登录路径。"><Select allowClear options={connections.filter((item) => item.methodKind === 'google' || item.methodKind === 'password').map((item) => ({ value: item.connectionKey, label: item.connectionKey }))} /></Form.Item>
            <Alert type="warning" showIcon style={{ marginBottom: 16 }} message="号码换主风险" description="单因素短信 OTP 只能证明当前控制该号码，不能识别是否仍是原持有人。敏感资源应要求更强认证。" />
            <Button type="primary" htmlType="submit" loading={saving}>保存手机入口策略</Button>
          </Form>
        </Card>
      </Col>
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
        <Card bordered={false} title="新增 App 认证入口（高级）" style={{ height: '100%' }}>
          <Form form={realmForm} layout="vertical" onFinish={createRealm}>
            <Form.Item name="realmKey" label="Realm key" rules={[{ required: true, pattern: /^[a-z][a-z0-9-]{0,63}$/ }]}><Input placeholder="shop-web" /></Form.Item>
            <Form.Item name="name" label="显示名称" rules={[{ required: true }]}><Input placeholder="Shop Web" /></Form.Item>
            <Form.Item name="identityDomainId" label="Identity Domain" rules={[{ required: true }]}>
              <Select options={domains.map((item) => ({ value: String(item.identityDomainId), label: item.name + ' (' + item.domainKey + ')' }))} />
            </Form.Item>
            <Form.Item name="completionRedirectUri" label="登录完成后跳转（可选）" rules={[{ type: 'url', message: '请输入有效 URL' }]}>
              <Input placeholder="https://portal.example/" />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={saving}>创建 App Realm</Button>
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
            <Form.Item name="displayOrder" label="展示顺序" initialValue={0}><InputNumber min={0} max={1000} /></Form.Item>
            <Button type="primary" htmlType="submit" loading={saving}>绑定 Connection</Button>
          </Form>
        </Card>
      </Col>
      <Col xs={24}>
        <Card bordered={false} title="调整已绑定登录方式" size="small">
          <Form form={bindingUpdateForm} layout="inline" onFinish={updateBinding}>
            <Form.Item name="realmKey" label="Realm" rules={[{ required: true }]}><Select style={{ minWidth: 180 }} options={realms.map((item) => ({ value: item.realmKey, label: item.name }))} onChange={() => bindingUpdateForm.setFieldsValue({ connectionKey: undefined })} /></Form.Item>
            <Form.Item name="connectionKey" label="Connection" rules={[{ required: true }]}><Select style={{ minWidth: 210 }} options={boundConnections.map((item) => ({ value: item.connection.connectionKey, label: item.connection.connectionKey }))} onChange={(key) => {
              const binding = boundConnections.find((item) => item.connection.connectionKey === key);
              bindingUpdateForm.setFieldsValue({ enabled: binding?.enabled === true, isDefault: binding?.isDefault === true, displayOrder: binding?.displayOrder ?? 0 });
            }} /></Form.Item>
            <Form.Item name="enabled" label="开放" valuePropName="checked"><Switch /></Form.Item>
            <Form.Item name="isDefault" label="默认" valuePropName="checked"><Switch /></Form.Item>
            <Form.Item name="displayOrder" label="顺序"><InputNumber min={0} max={1000} /></Form.Item>
            <Button type="primary" htmlType="submit" loading={saving}>保存绑定</Button>
          </Form>
        </Card>
      </Col>
    </Row>
  );
}

function ProviderOnboarding({ realms, connections, archivedConnections, onSaved }) {
  const [catalog, setCatalog] = useState([]);
  const [providerKind, setProviderKind] = useState('supabase');
  const [mode, setMode] = useState('manual');
  const [run, setRun] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  useEffect(() => { authConsoleApi.onboardingCatalog().then((result) => { if (result.success) setCatalog(result.data || []); }); }, []);
  const manifest = catalog.find((item) => item.providerKind === providerKind);
  const isBuiltInUsernamePassword = providerKind === 'username-password';
  const existingUsernamePassword = [...(connections || []), ...(archivedConnections || [])].find((item) => item.connectionKey === 'username-password');
  const supportsManaged = manifest?.capabilities?.includes('managed');
  useEffect(() => {
    if (isBuiltInUsernamePassword) {
      setMode('manual');
      form.setFieldsValue({ connectionKey: 'username-password', allowUsername: true, allowEmail: true, allowPhone: true, registrationEnabled: true, minimumPasswordLength: 8, maximumPasswordLength: 128 });
    }
  }, [form, isBuiltInUsernamePassword]);
  const submit = async () => {
    if (isBuiltInUsernamePassword && existingUsernamePassword) {
      message.info('用户名密码方式已存在；请在正式 Connections 列表中启用、停用、归档或恢复。');
      return;
    }
    const values = await form.validateFields();
    setBusy(true);
    const activeFields = mode === 'manual'
      ? (manifest?.manualPublicFields || []).concat(manifest?.runtimeSecretFields || [])
      : (manifest?.provisioningCredentialFields || []);
    const input = Object.fromEntries(activeFields.map((field) => [field.key, values[field.key]]));
    const result = mode === 'manual'
      ? await authConsoleApi.onboardingManualPlan({ providerKind, connectionKey: values.connectionKey, input, realmKey: values.realmKey, isDefault: values.isDefault })
      : await authConsoleApi.onboardingManagedDiscover({ providerKind, integrationKey: values.integrationKey, provisioningPayload: input, realmKey: values.realmKey, isDefault: values.isDefault });
    setBusy(false);
    if (showResult(result, '已生成配置计划')) {
      setRun({ ...(result.data || {}), _input: input, _connectionKey: values.connectionKey, _realmKey: values.realmKey, _isDefault: values.isDefault, _integrationKey: values.integrationKey });
      form.resetFields();
      if (isBuiltInUsernamePassword) form.setFieldsValue({ connectionKey: 'username-password' });
    }
  };
  const apply = async () => {
    if (!run?.plan) return;
    const values = run._input || {};
    setBusy(true);
    const result = mode === 'manual'
      ? await authConsoleApi.onboardingManualApply({ runId: run.runId, planVersion: String(run.plan.version), providerKind, connectionKey: run._connectionKey, input: values, realmKey: run._realmKey, isDefault: run._isDefault })
      : await authConsoleApi.onboardingManagedApply({ runId: run.runId, planVersion: String(run.plan.version), providerKind, connectionKey: run.plan.publicPreview?.resources?.[0]?.connectionKey || run._integrationKey, realmKey: run._realmKey, isDefault: run._isDefault });
    setBusy(false);
    if (showResult(result, 'Provider 已接入')) { setRun(null); onSaved(); }
  };
  const renderFields = mode === 'manual'
    ? (manifest?.manualPublicFields || []).concat(manifest?.runtimeSecretFields || [])
    : (manifest?.provisioningCredentialFields || []);
  const fieldRules = (field) => [
    ...(field.required ? [{ required: true, message: '请填写' + field.label }] : []),
    ...(field.type === 'url' ? [{ type: 'url', message: '请输入完整 URL，必须包含 http:// 或 https://' }] : []),
    ...(field.pattern ? [{ pattern: new RegExp(field.pattern), message: field.label + '格式不正确' }] : []),
  ];
  return (
    <Card bordered={false} title={<Space><RocketOutlined />Provider Onboarding（推荐）</Space>} style={{ marginBottom: 20 }}>
      <Alert showIcon type="info" style={{ marginBottom: 16 }} message="先生成计划，再确认写入" description="手动和托管模式最终都会生成同一类 Connection。用户名密码是可选内置方式，不需要 Secret；未启用时 C 端密码登录不会开放。" />
      {providerKind === 'auth0' && mode === 'manual' && <Alert showIcon type="warning" style={{ marginBottom: 16 }} message="请使用 Auth0 的登录 Application，不要使用 Management API / M2M 凭据" description="在 Auth0 Dashboard → Applications 中选择或创建 Regular Web Application；Callback URL 必须同时填在本页和 Auth0 的 Allowed Callback URLs 中。" />}
      {providerKind === 'auth0' && mode === 'managed' && <Alert showIcon type="info" style={{ marginBottom: 16 }} message="管理凭据只用于自动发现" description="此模式使用 Management API / M2M 凭据读取 Tenant 配置；它不会成为用户登录时使用的 Client ID 或 Client Secret。" />}
      {isBuiltInUsernamePassword && <Alert showIcon type="info" style={{ marginBottom: 16 }} message="密码安全底线由平台固定" description="可配置登录标识、开放注册和密码长度。哈希算法、最短 8 位、最多 128 位、限流、反枚举与认证事务有效期不能在控制台关闭或降低；忘记密码需先接入已验证的投递通道。" />}
      {isBuiltInUsernamePassword && existingUsernamePassword && <Alert showIcon type="warning" style={{ marginBottom: 16 }} message="用户名密码方式已配置" description={existingUsernamePassword.archivedAt ? '当前已归档；请在“已归档 Connection”中恢复后再启用。' : '当前状态：' + (existingUsernamePassword.enabled ? '已启用。' : '已停用。') + ' 请在上方正式 Connections 列表管理它，避免重复创建。'} />}
      <Form form={form} layout="vertical" onFinish={submit}>
        <Row gutter={16}>
          <Col xs={24} md={8}><Form.Item label="Provider"><Select data-testid="auth-onboarding-provider" value={providerKind} onChange={(value) => { setProviderKind(value); form.resetFields(); setRun(null); }} options={catalog.map((item) => ({ value: item.providerKind, label: item.providerKind === 'google' ? 'Google（直连）' : item.providerKind === 'supabase' ? 'Supabase' : item.providerKind === 'username-password' ? '用户名密码（内置）' : 'Auth0 / OIDC' }))} /></Form.Item></Col>
          <Col xs={24} md={8}><Form.Item label="接入方式"><Select data-testid="auth-onboarding-mode" value={mode} disabled={isBuiltInUsernamePassword} onChange={(value) => { setMode(value); form.resetFields(); setRun(null); }} options={[{ value: 'manual', label: isBuiltInUsernamePassword ? '平台内置' : '手动配置' }, ...(supportsManaged ? [{ value: 'managed', label: '管理凭据自动发现' }] : [])]} /></Form.Item></Col>
          <Col xs={24} md={8}><Form.Item name={mode === 'manual' ? 'connectionKey' : 'integrationKey'} label={mode === 'manual' ? 'Connection key' : 'Integration key'} rules={[{ required: true }]}><Input data-testid="auth-onboarding-connection-key" disabled={isBuiltInUsernamePassword} placeholder={isBuiltInUsernamePassword ? 'username-password' : mode === 'manual' ? 'supabase-web' : 'supabase-project'} /></Form.Item></Col>
        </Row>
        <Row gutter={16}>{renderFields.map((field) => <Col xs={24} md={12} key={field.key}>{field.type === 'boolean' ? <Form.Item name={field.key} label={field.label} extra={field.help} valuePropName="checked"><Switch data-testid={'auth-onboarding-field-' + field.key} checkedChildren="允许" unCheckedChildren="关闭" /></Form.Item> : <Form.Item name={field.key} label={field.label} extra={field.help} rules={fieldRules(field)}>{field.type === 'number' ? <InputNumber data-testid={'auth-onboarding-field-' + field.key} style={{ width: '100%' }} min={field.key === 'minimumPasswordLength' ? 8 : 1} max={field.key === 'maximumPasswordLength' ? 128 : undefined} /> : <Input data-testid={'auth-onboarding-field-' + field.key} type={field.type === 'secret' ? 'password' : 'text'} autoComplete={field.type === 'secret' ? 'new-password' : 'off'} placeholder={field.type === 'secret' ? '仅本次提交，保存后不可查看' : field.placeholder || field.key} />}</Form.Item>}</Col>)}</Row>
        <Row gutter={16}><Col xs={24} md={12}><Form.Item name="realmKey" label="认证入口" extra="留空时自动接入默认 C端认证入口；只有多 App 时才选择其他 Realm。"><Select data-testid="auth-onboarding-realm" allowClear placeholder="默认：默认 C端认证入口" options={realms.map((item) => ({ value: item.realmKey, label: item.name + ' (' + item.realmKey + ')' }))} /></Form.Item></Col><Col xs={24} md={6}><Form.Item name="isDefault" label="设为该入口的默认登录方式" valuePropName="checked"><Switch data-testid="auth-onboarding-default" /></Form.Item></Col></Row>
        <Button data-testid="auth-onboarding-plan" type="primary" htmlType="submit" loading={busy} disabled={isBuiltInUsernamePassword && !!existingUsernamePassword}>{isBuiltInUsernamePassword ? '生成启用计划' : mode === 'manual' ? '生成手动配置计划' : '开始自动发现'}</Button>
      </Form>
      {run?.plan && <Card data-testid="auth-onboarding-preview" size="small" style={{ marginTop: 16 }} title={'计划 v' + run.plan.version}><Descriptions column={1} size="small"><Descriptions.Item label="状态">{run.status}</Descriptions.Item><Descriptions.Item label="公开配置预览"><Text code>{JSON.stringify(run.plan.publicPreview)}</Text></Descriptions.Item><Descriptions.Item label="动作">{run.plan.actions.map((action) => <Tag color={action.highImpact ? 'red' : 'blue'} key={action.key}>{action.summary}</Tag>)}</Descriptions.Item><Descriptions.Item label="权限摘要">{(run.plan.permissionSummary || []).length ? run.plan.permissionSummary.join(', ') : '不需要外部管理权限'}</Descriptions.Item></Descriptions><Space style={{ marginTop: 12 }}><Button data-testid="auth-onboarding-apply" type="primary" onClick={apply} loading={busy}>确认并应用</Button><Button onClick={() => { setRun(null); }}>取消计划</Button></Space></Card>}
    </Card>
  );
}

function IdentifierDisputes() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    const result = await authConsoleApi.identifierDisputes();
    setLoading(false);
    if (result.success) setRows(result.data || []);
    else showResult(result, '读取争议失败');
  }, []);
  useEffect(() => { void load(); }, [load]);
  const review = async (item, decision) => {
    setLoading(true);
    const result = await authConsoleApi.reviewIdentifierDispute(item.id, decision);
    if (showResult(result, '争议审查已记录')) await load();
    else setLoading(false);
  };
  return <>
    <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="号码证明不能转移现有账号" description="此处只记录审查结论。联系值已脱敏为摘要；人工恢复须另核实双方身份和业务数据归属。" />
    <Table rowKey="id" loading={loading} dataSource={rows} pagination={{ pageSize: 10 }} columns={[
      { title: '争议', dataIndex: 'id', render: (value) => <Text code>{value}</Text> },
      { title: '类型', dataIndex: 'kind' },
      { title: '摘要', dataIndex: 'lookupDigest', render: (value) => <Text code>{String(value).slice(0, 12)}…</Text> },
      { title: '申请用户', dataIndex: 'actorUserId' },
      { title: '当前归属', dataIndex: 'ownerUserId', render: (value) => value || '未占用' },
      { title: '状态', dataIndex: 'status', render: (value) => <Tag color={value === 'open' ? 'orange' : 'green'}>{value}</Tag> },
      { title: '操作', render: (_, item) => item.status === 'open' ? <Space><Button size="small" onClick={() => { void review(item, 'no-transfer'); }}>维持归属</Button><Button size="small" onClick={() => { void review(item, 'manual-recovery-required'); }}>转人工恢复</Button></Space> : item.decision },
    ]} />
  </>;
}

function AdvancedOperations({ credentials, domains, realms, connections, bindings, onSaved }) {
  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Alert
        type="warning"
        showIcon
        message="高级运维：直接修改底层认证资源"
        description="正常接入请使用“接入供应商”。此处用于历史迁移、故障修复或尚无专属向导的 Provider；修改前请确认不会影响已有用户身份映射。"
      />
      <Collapse
        items={[
          { key: 'credential', label: <Space><LockOutlined />原始 Credential 保险箱</Space>, children: <CredentialWriter credentials={credentials} onSaved={onSaved} /> },
          { key: 'connection', label: <Space><SafetyCertificateOutlined />原始 Connection 配置</Space>, children: <ConnectionWriter credentials={credentials} onSaved={onSaved} /> },
          { key: 'realm', label: <Space><LinkOutlined />Realm 与入口绑定维护</Space>, children: <RealmWriter domains={domains} realms={realms} connections={connections} bindings={bindings} onSaved={onSaved} /> },
          { key: 'disputes', label: <Space><SafetyCertificateOutlined />账号标识归属争议</Space>, children: <IdentifierDisputes /> },
        ]}
      />
    </Space>
  );
}

export default function AuthConsole() {
  const [summary, setSummary] = useState({ identityDomains: [], realms: [], connections: [], bindings: [] });
  const [credentials, setCredentials] = useState([]);
  const [readiness, setReadiness] = useState(null);
  const [integrations, setIntegrations] = useState([]);
  const [archivedConnections, setArchivedConnections] = useState([]);
  const [testConnections, setTestConnections] = useState([]);
  const [editingConnection, setEditingConnection] = useState(null);
  const [loading, setLoading] = useState(true);
  const [changing, setChanging] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    const result = await Promise.all([
      authConsoleApi.summary(), authConsoleApi.credentials(), authConsoleApi.readiness(), authConsoleApi.onboardingIntegrations(),
      authConsoleApi.archivedConnections(), authConsoleApi.testConnections(),
    ]);
    if (result[0].success) setSummary(result[0].data || {});
    if (result[1].success) setCredentials(result[1].data || []);
    if (result[2].success) setReadiness(result[2].data);
    if (result[3].success) setIntegrations(result[3].data || []);
    if (result[4].success) setArchivedConnections(result[4].data || []);
    if (result[5].success) setTestConnections(result[5].data || []);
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
  const archive = (connection) => {
    Modal.confirm({
      title: '归档 Connection',
      content: '归档会先停用该登录入口、撤销其活跃会话，并从正式列表与 Realm 选择器隐藏。身份映射和审计历史会保留，之后可恢复为“停用”。',
      okText: '停用并归档',
      okButtonProps: { danger: true },
      onOk: async () => {
        const key = 'archive:' + connection.connectionKey;
        setChanging(key);
        const result = await authConsoleApi.archiveConnection(connection.connectionKey);
        setChanging('');
        if (showResult(result, 'Connection 已归档')) load();
      },
    });
  };
  const restore = (connection) => {
    Modal.confirm({
      title: '恢复 Connection',
      content: '恢复后仍保持停用；请确认配置无误后，再单独启用登录入口。',
      okText: '恢复为停用',
      onOk: async () => {
        const key = 'restore:' + connection.connectionKey;
        setChanging(key);
        const result = await authConsoleApi.restoreConnection(connection.connectionKey);
        setChanging('');
        if (showResult(result, 'Connection 已恢复，当前保持停用')) load();
      },
    });
  };
  const columns = [
    { title: 'Connection', dataIndex: 'connectionKey', render: (value) => <Text code>{value}</Text> },
    { title: 'Provider', dataIndex: 'driverKey', render: (value, item) => <Tag color={driverColor(value)}>{connectionMethodLabel(item)}</Tag> },
    { title: '就绪', render: (_, item) => item.methodKind === 'google' ? <Badge {...bindingReadiness({ enabled: true, connection: item })} /> : <Text type="secondary">—</Text> },
    { title: 'Credential', render: (_, item) => item.credentialRef ? <Tag color="gold" icon={<LockOutlined />}>{item.credentialRef + ' · v' + item.credentialVersion}</Tag> : <Text type="secondary">未绑定</Text> },
    { title: '公开配置', dataIndex: 'publicConfig', render: (value) => <Tooltip title={configText(value)}><Text ellipsis style={{ maxWidth: 220, display: 'inline-block' }}>{configText(value)}</Text></Tooltip> },
    { title: '状态', dataIndex: 'enabled', render: (value) => <Badge status={value ? 'success' : 'default'} text={value ? '已启用' : '已停用'} /> },
    { title: '操作', render: (_, item) => <Space size={6}>{['generic-oidc', 'supabase-jwks', 'local-password'].includes(item.driverKey) && <Button size="small" onClick={() => setEditingConnection(item)}>编辑</Button>}<Button size="small" danger={item.enabled} loading={changing === item.connectionKey} onClick={() => toggle(item)}>{item.enabled ? '停用' : '启用'}</Button><Button size="small" danger loading={changing === 'archive:' + item.connectionKey} onClick={() => archive(item)}>归档</Button></Space> },
  ];
  const archivedColumns = [
    { title: 'Connection', dataIndex: 'connectionKey', render: (value) => <Text code>{value}</Text> },
    { title: 'Provider', dataIndex: 'driverKey' },
    { title: '归档时间', dataIndex: 'archivedAt', render: (value) => value ? new Date(value).toLocaleString() : '—' },
    { title: '操作', render: (_, item) => <Button size="small" icon={<RollbackOutlined />} loading={changing === 'restore:' + item.connectionKey} onClick={() => restore(item)}>恢复</Button> },
  ];
  const testColumns = [
    { title: '测试 Connection', dataIndex: 'connectionKey', render: (value) => <Text code>{value}</Text> },
    { title: 'Provider', dataIndex: 'driverKey' },
    { title: '状态', dataIndex: 'enabled', render: (value) => <Badge status={value ? 'processing' : 'default'} text={value ? '已启用（测试）' : '已停用'} /> },
    { title: '操作', render: (_, item) => <Button size="small" danger icon={<InboxOutlined />} loading={changing === 'archive:' + item.connectionKey} onClick={() => archive(item)}>归档测试资源</Button> },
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
            {realm.phoneLogin?.mode !== 'disabled' && <div style={{ marginBottom: 10 }}><Badge status={realm.phoneLogin?.ready ? 'success' : 'warning'} text={'手机登录：' + (realm.phoneLogin?.mode === 'preferred' ? '首选' : '可选') + (realm.phoneLogin?.ready ? ' · 就绪' : ' · 未就绪')} /><Text type="secondary" style={{ marginLeft: 8 }}>{realm.phoneLogin?.ready ? '' : realm.phoneLogin?.reason}</Text></div>}
            {(bindings[realm.realmId] || []).length ? <Space direction="vertical" size={6} style={{ width: '100%' }}>{(bindings[realm.realmId] || []).map((binding) => (
              <div key={binding.realmConnectionId} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <Space><LinkOutlined /><Text code>{binding.connection?.connectionKey || binding.connectionId}</Text><Tag color={driverColor(binding.connection?.driverKey)}>{driverLabel(binding.connection?.driverKey || 'unknown')}</Tag>{binding.isDefault && <Tag color="blue">默认</Tag>}</Space>
                <Badge {...bindingReadiness(binding)} />
              </div>
            ))}</Space> : <Text type="secondary">尚未绑定 Provider Connection</Text>}
          </Card></Col>
        ))}</Row> : <Empty description="先创建或选择认证入口，再接入一个登录方式" />}
      </Card>
      {integrations.length > 0 && <Card bordered={false} title="Provider Integrations 状态" style={{ marginBottom: 20 }}><Table rowKey="integrationId" pagination={false} dataSource={integrations} columns={[{ title: 'Integration', dataIndex: 'integrationKey', render: (value) => <Text code>{value}</Text> }, { title: 'Provider', dataIndex: 'providerKind' }, { title: '模式', dataIndex: 'mode' }, { title: '状态', dataIndex: 'status', render: (value) => <Badge status={value === 'active' ? 'success' : 'warning'} text={value} /> }, { title: '最近发现', dataIndex: 'lastDiscoveredAt', render: (value) => value ? new Date(value).toLocaleString() : '—' }, { title: '同步', dataIndex: 'syncStatus', render: (value) => value || '—' }]} /></Card>}
      <Card bordered={false} title="正式 Connections" style={{ marginBottom: 20 }}><Table rowKey="connectionId" columns={columns} dataSource={summary.connections || []} loading={loading} pagination={false} /></Card>
      <Collapse style={{ marginBottom: 20 }} items={[
        { key: 'archived', label: <Space><InboxOutlined />已归档 Connection（{archivedConnections.length}）</Space>, children: <><Alert type="info" showIcon style={{ marginBottom: 12 }} message="归档会保留身份映射和审计历史；恢复后保持停用。" /><Table rowKey="connectionId" columns={archivedColumns} dataSource={archivedConnections} pagination={false} /></> },
        { key: 'test', label: <Space><ExperimentOutlined />测试资源（{testConnections.length}）</Space>, children: <><Alert type="warning" showIcon style={{ marginBottom: 12 }} message="这些 Connection 由真实 Provider/E2E 验收创建，不会作为正式登录入口显示。" /><Table rowKey="connectionId" columns={testColumns} dataSource={testConnections} pagination={false} /></> },
      ]} />
      <Tabs defaultActiveKey="onboarding" items={[
        { key: 'onboarding', label: <Space><RocketOutlined />接入供应商（推荐）</Space>, children: <ProviderOnboarding realms={summary.realms || []} connections={summary.connections || []} archivedConnections={archivedConnections} onSaved={load} /> },
        { key: 'advanced', label: <Space><ToolOutlined />维护与迁移</Space>, children: <AdvancedOperations credentials={credentials} domains={summary.identityDomains || []} realms={summary.realms || []} connections={summary.connections || []} bindings={summary.bindings || []} onSaved={load} /> },
      ]} />
      <ConnectionEditor connection={editingConnection} onClose={() => setEditingConnection(null)} onSaved={load} />
    </div>
  );
}
