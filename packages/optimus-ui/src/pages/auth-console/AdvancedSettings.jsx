import { useCallback, useEffect, useState } from 'react';
import { Alert, Collapse, Descriptions, Form, Input, Select, Space, Table, Typography, message } from 'antd';
import PermButton from '../../shared/components/PermButton';
import { authConsoleApi } from '../../apis/auth';
import { methodLabel } from './source-model';
import { requireSuccess } from './auth-result';

const { Text, Title } = Typography;
function IdentifierDisputes() {
  const [rows, setRows] = useState([]);
  const load = useCallback(async () => {
    try { setRows(requireSuccess(await authConsoleApi.identifierDisputes())); } catch (error) { message.error(error.message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return <Table rowKey="identifierAuditId" dataSource={rows} pagination={false} columns={[
    { title: '状态', dataIndex: 'status' }, { title: '事件', dataIndex: 'action' },
    { title: '标识类型', dataIndex: 'identifierKind' }, { title: '时间', dataIndex: 'createdAt', render: value => new Date(value).toLocaleString() },
    { title: '处理', render: (_, row) => <PermButton code="platform:auth:write" what="记录账号归属审查" size="small" disabled={row.status !== "open"}
      onClick={async () => { try { requireSuccess(await authConsoleApi.reviewIdentifierDispute(row.identifierAuditId, 'no-transfer')); await load(); } catch (error) { message.error(error.message); } }}>确认不转移账号归属</PermButton> },
  ]} />;
}

export default function AdvancedSettings({ catalog = [], summary, archived, tests, readiness, onSaved }) {
  const [domainKey, setDomainKey] = useState(null);
  const [policyForm] = Form.useForm();
  const [newForm] = Form.useForm();
  const trusted = Form.useWatch('trustedEmailSources', policyForm) || [];
  const domain = summary.identityDomains.find(item => item.domainKey === domainKey) || summary.identityDomains[0];
  useEffect(() => { if (domain) policyForm.setFieldsValue(domain.linkPolicy); }, [domain, policyForm]);
  const perform = async operation => {
    try { requireSuccess(await operation()); await onSaved(); message.success('设置已保存'); }
    catch (error) { message.error(error.message); }
  };
  const addDomain = async () => {
    try { const values = await newForm.validateFields(); await perform(() => authConsoleApi.createIdentityDomain({ domainKey: 'directory-' + crypto.randomUUID().slice(0, 8), name: values.name })); }
    catch {}
  };
  const savePolicy = async () => {
    const values = await policyForm.validateFields();
    await perform(() => authConsoleApi.updateIdentityDomainLinkPolicy(domain.domainKey, { version: 1, ...values, trustedPhoneSources: values.trustedPhoneSources || [] }));
  };
  return <Space direction="vertical" size={24} style={{ width: '100%' }}>
    <Alert type="info" showIcon message="账号归属与来源配置独立" description="用户目录决定账号和已验证标识的唯一范围。来源和登录方式决定如何认证；项目决定展示哪些入口。" />
    <section><Title level={4}>用户目录与关联规则</Title>
      <Select aria-label="选择用户目录" value={domain?.domainKey} onChange={setDomainKey} style={{ minWidth: 260, marginBottom: 20 }}
        options={summary.identityDomains.map(item => ({ value: item.domainKey, label: item.name }))} />
      {domain && <Form form={policyForm} layout="vertical" style={{ maxWidth: 660 }}>
        <Form.Item name="trustedEmailSources" label="可信邮箱证明来源" extra="仅接受经过服务端核验的当前证明；资料字段中的邮箱不会因此变成可信标识。">
          <Select mode="tags" options={[...new Set(catalog.flatMap(item => [...(item.contactProofSources?.email || []), ...(item.identityEvidenceCapability?.sources?.email ? [item.identityEvidenceCapability.sources.email] : [])]))].map(value => ({ value, label: value }))} /></Form.Item>
        <Form.Item name="autoLinkEmailSources" label="允许自动关联的邮箱来源" extra="只可选择可信来源；留空时要求旧账号补证或主动绑定。">
          <Select mode="multiple" options={trusted.map(value => ({ value, label: value }))} /></Form.Item>
        <Form.Item name="trustedPhoneSources" label="可信手机号证明来源" extra="仅当前短信验证证明可以占用手机号标识；冲突仍要求旧账号补证，不静默合并。">
          <Select mode="tags" options={[...new Set(catalog.flatMap(item => [...(item.contactProofSources?.phone || []), ...(item.identityEvidenceCapability?.sources?.phone ? [item.identityEvidenceCapability.sources.phone] : [])]))].map(value => ({ value, label: value }))} /></Form.Item>
        <Form.Item name="unverifiedEmailAction" label="缺少邮箱验证证明时" rules={[{ required: true }]}><Select options={[
          { value: 'pending', label: '要求补充验证' }, { value: 'independent', label: '允许独立账号，不占用邮箱标识' },
        ]} /></Form.Item>
        <PermButton code="platform:auth:write" what="修改账号关联规则" onClick={savePolicy}>保存规则</PermButton>
      </Form>}
      <Collapse ghost items={[{ key: 'new', label: '新建独立用户目录', children: <Form form={newForm} layout="inline">
        <Form.Item name="name" label="目录名称" rules={[{ required: true, whitespace: true, max: 100 }]}><Input /></Form.Item>
        <PermButton code="platform:auth:write" what="创建用户目录" onClick={addDomain}>创建</PermButton>
      </Form> }]} />
    </section>
    <Collapse items={[
      { key: 'archive', label: '已归档登录方式', children: <Table rowKey="connectionKey" pagination={false} dataSource={archived} columns={[
        { title: '名称', render: (_, row) => methodLabel(row) }, { title: 'SDK 标识', dataIndex: 'connectionKey', render: value => <Text copyable>{value}</Text> },
        { title: '操作', render: (_, row) => <PermButton code="platform:auth:write" what="恢复登录方式" onClick={() => perform(() => authConsoleApi.restoreConnection(row.connectionKey))}>恢复为暂停</PermButton> },
      ]} /> },
      { key: 'tests', label: '测试资源', children: <Table rowKey="connectionKey" pagination={false} dataSource={tests} columns={[
        { title: '标识', dataIndex: 'connectionKey' },
        { title: '操作', render: (_, row) => <PermButton code="platform:auth:write" what="归档测试资源" onClick={() => perform(() => authConsoleApi.archiveConnection(row.connectionKey))}>归档</PermButton> },
      ]} /> },
      { key: 'disputes', label: '账号标识归属争议', children: <IdentifierDisputes /> },
      { key: 'runtime', label: '运行环境', children: <Descriptions size="small" column={1}><Descriptions.Item label="数据库">{readiness?.databaseProvider}</Descriptions.Item>
        <Descriptions.Item label="缓存">{readiness?.cacheProvider}</Descriptions.Item><Descriptions.Item label="当前环境">{readiness?.mode}</Descriptions.Item></Descriptions> },
    ]} />
  </Space>;
}
