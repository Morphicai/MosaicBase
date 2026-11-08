import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Badge, Button, Card, Col, Empty, Form, Input, Modal, Popconfirm, Row, Select, Space,
  Statistic, Switch, Table, Tag, Tooltip, Typography, message,
} from 'antd';
import { CloudServerOutlined, PlusOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { serviceOpsApi } from '../../apis/serviceOps';
import PermButton from '../../shared/components/PermButton';

/**
 * 服务状态面板:目录登记(唯一接入面) + 探测结果(api 侧 15s 一轮,内存态)
 * + 子应用自声明(manifest,落库,60s 一轮) + 事件流(outbox 最近 N 条)。
 *
 * manifest 与探测分成两块展示,不是排版偏好:一个服务可以 /health 200 得很健康,
 * 同时 manifest 拿不到——那是「活着但没自声明」。混在一起迟早有人把两者当一件事。
 * 登记走 /system/services(有 URL/联动校验并发审计事件),不再推荐去数据集合页裸改。
 * 10s 轮询而不是 websocket:运维速览页,实时性要求就到这,别为它建长连接。
 */
const POLL_MS = 10_000;

/**
 * 信任级别与能力授权。与后端 service-trust.constants.ts 对应——
 * 后端会按白名单校验 grants,这里的选项漏了某项只是界面上选不到,不会静默写坏数据。
 */
const TRUST_LEVEL_OPTIONS = [
  { value: 'first-party', label: '一方(内部团队/同一部署)' },
  { value: 'second-party', label: '二方(内部独立团队)' },
  { value: 'third-party', label: '三方(外包/外部供应商)' },
];

const GRANT_OPTIONS = [
  'user-profile:read-basic',
  'user-profile:read-full',
  'points:grant',
  'oss:upload',
  'shortlink:create',
  'cache:read',
  'cache:write',
].map((v) => ({ value: v, label: v }));

/**
 * Builtin_Core_Service 固定四个 key(与后端 builtin-services.config.ts 的
 * builtinCoreServices() 一一对应)。这些行 entryType 固定为 none,不接
 * manifest/install 流程,后端 upsert()/remove() 会直接 400 拒绝——这里
 * 提前拦截只是为了不让运维填完整张表单才收到失败,不是唯一的把关点。
 */
const BUILTIN_CORE_SERVICE_KEYS = new Set(['optimus-api', 'agent-service', 'optimus-ui', 'optimus-next']);

const fmtUptime = (sec) => {
  if (sec == null) return '-';
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86400) return `${(sec / 3600).toFixed(1)}h`;
  return `${(sec / 86400).toFixed(1)}d`;
};

const ServiceCard = ({ s }) => {
  const m = s.metrics || null;
  return (
    <Card size="small" style={{ height: '100%' }}>
      <Space direction="vertical" size={4} style={{ width: '100%' }}>
        <Space>
          <Badge status={s.ok ? 'success' : 'error'} />
          <Typography.Text strong>{s.name}</Typography.Text>
        </Space>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{s.baseUrl}</Typography.Text>
        {s.ok ? (
          <Space size="large">
            <Statistic title="延迟" value={s.latencyMs} suffix="ms" valueStyle={{ fontSize: 16 }} />
            {m && <Statistic title="内存" value={m.memory?.rssMB} suffix="MB" valueStyle={{ fontSize: 16 }} />}
            {m && <Statistic title="运行" value={fmtUptime(m.uptimeSec)} valueStyle={{ fontSize: 16 }} />}
          </Space>
        ) : (
          <Typography.Text type="danger" style={{ fontSize: 12 }}>{s.error || '不可达'}</Typography.Text>
        )}
        {m?.eventLoopMs && (
          <Tooltip title="事件循环延迟 p50 / p99">
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              <ThunderboltOutlined /> loop {m.eventLoopMs.p50}ms / {m.eventLoopMs.p99}ms
              {m.requests && <> · 近1分钟 {m.requests.lastMinute?.count ?? 0} 请求</>}
            </Typography.Text>
          </Tooltip>
        )}
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          探测于 {s.checkedAt?.replace('T', ' ').slice(5, 19)}
        </Typography.Text>
      </Space>
    </Card>
  );
};

/** 目录登记表单(新建/编辑共用)。embedUrl 变更要二次确认——它决定 token 发给谁 */
/** 「不归组」在表单里的取值。用空串而不是 undefined,Select 才能把它当成一个能选中的选项 */
const ROOT_PARENT = '';

const RegistryModal = ({ open, initial, registry, onClose, onSaved }) => {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const isEdit = Boolean(initial?.key);
  // 只有顶层记录能当父(菜单两层封顶),且不能选自己
  const all = registry || [];
  const childKeys = all.filter((r) => r.parentKey === initial?.key).map((r) => r.key);
  const hasChildren = isEdit && childKeys.length > 0;
  // "顶层"是一个可选项,不是"什么都不选"。靠 allowClear 的 ✕ 表达"不归组"太隐蔽——
  // 下拉里看不到这个选择存在,编辑一条已归组的记录时更难发现怎么把它移回顶层
  const parentOptions = [
    { value: ROOT_PARENT, label: '顶层菜单(不归组)' },
    ...all
      .filter((r) => r.key !== initial?.key && !r.parentKey)
      .map((r) => ({ value: r.key, label: `${r.menuTitle || r.name} (${r.key})` })),
  ];

  useEffect(() => {
    // 新建默认一方:存量与内部服务都是这个级别。三方必须手动改,
    // 免得漏改导致外部供应商拿到一方的默认授权集
    if (!open) return;
    const base = initial || { enabled: true, entryType: 'none', trustLevel: 'first-party' };
    const permCodes = Array.isArray(base.permCodes)
      ? base.permCodes
      : (base.permCode ? [base.permCode] : []);
    form.setFieldsValue({
      ...base,
      permCodes: permCodes.join('\n'),
      gatewayTargets: base.gatewayTargets ? JSON.stringify(base.gatewayTargets, null, 2) : '',
      parentKey: base.parentKey || ROOT_PARENT,
    });
  }, [open, initial, form]);

  const submit = async () => {
    const values = await form.validateFields();
    if (typeof values.permCodes === 'string') {
      const permCodes = values.permCodes.split(/[\n,]/).map((code) => code.trim()).filter(Boolean);
      if (permCodes.length) values.permCodes = permCodes;
      else delete values.permCodes;
    }
    if (typeof values.gatewayTargets === 'string') {
      const raw = values.gatewayTargets.trim();
      if (raw) {
        try {
          values.gatewayTargets = JSON.parse(raw);
        } catch {
          message.error('Gateway targets 必须是合法 JSON');
          return;
        }
      } else {
        delete values.gatewayTargets;
      }
    }
    // 后端把空串也归一成 null,这里再转一次是为了请求体本身就干净
    if (values.parentKey === ROOT_PARENT) values.parentKey = undefined;
    const doSave = async () => {
      setSaving(true);
      const res = isEdit
        ? await serviceOpsApi.update(initial.key, values)
        : await serviceOpsApi.register(values);
      setSaving(false);
      if (res.success) { message.success(isEdit ? '已更新' : '已登记'); onSaved(); }
      else message.error(res.msg || '保存失败');
    };
    // embedUrl 新增或变更 = 决定握手 token 发给哪个 origin,提示确认
    if (values.entryType === 'embed' && values.embedUrl && values.embedUrl !== initial?.embedUrl) {
      Modal.confirm({
        title: '确认嵌入地址',
        content: `基座将向 ${new URL(values.embedUrl).origin} 下发登录 token,请确认该地址可信`,
        okText: '确认登记',
        onOk: doSave,
      });
    } else {
      await doSave();
    }
  };

  return (
    <Modal
      title={isEdit ? `编辑:${initial.key}` : '登记服务'}
      open={open}
      onOk={submit}
      okText="保存"
      confirmLoading={saving}
      onCancel={onClose}
      width={640}
      destroyOnClose
    >
      <Form form={form} layout="vertical" size="small">
        {!isEdit && (
          <Form.Item name="key" label="key(小写 slug,即 /embed/:key)" rules={[
            { required: true, pattern: /^[a-z][a-z0-9-]{0,49}$/, message: '小写字母开头的 slug' },
          ]}>
            <Input placeholder="如 partner-service" />
          </Form.Item>
        )}
        <Space.Compact block>
          <Form.Item name="name" label="服务名" rules={[{ required: true }]} style={{ flex: 1 }}>
            <Input placeholder="给人看的名字" />
          </Form.Item>
          <Form.Item name="baseUrl" label="API 根(可含路径前缀)" rules={[{ required: true }]} style={{ flex: 2, marginLeft: 8 }}>
            <Input placeholder="如 http://localhost:8084/api" />
          </Form.Item>
        </Space.Compact>
        <Space.Compact block>
          <Form.Item name="scope" label="Gateway scope(平台分配)" style={{ flex: 1 }}
            rules={[{ pattern: /^[a-z][a-z0-9-]{0,49}$/, message: '小写单段业务域，如 order' }]}
            extra="子应用不在 manifest 中自报；scope 是 /api/{scope}、/admin/{scope} 的唯一业务域">
            <Input placeholder="如 order" />
          </Form.Item>
          <Form.Item name="gatewayTargets" label="Plane targets(JSON)" style={{ flex: 2, marginLeft: 8 }}
            extra="可选；未配置的 Plane 默认指向本服务。支持 page/publicApi/admin/internal">
            <Input.TextArea rows={3} placeholder={'{"publicApi":{"serviceKey":"order-service","basePath":""},"admin":{"serviceKey":"order-service","basePath":"/admin"}}'} />
          </Form.Item>
        </Space.Compact>
        <Space.Compact block>
          <Form.Item name="healthPath" label="健康检查路径" style={{ flex: 1 }}>
            <Input placeholder="默认 /health" />
          </Form.Item>
          <Form.Item name="metricsPath" label="指标路径" style={{ flex: 1, marginLeft: 8 }}>
            <Input placeholder="如 /metrics-lite,可空" />
          </Form.Item>
          <Form.Item name="toolsPath" label="Agent 工具端点" style={{ flex: 1, marginLeft: 8 }}>
            <Input placeholder="如 /system/agent/tools,可空" />
          </Form.Item>
        </Space.Compact>
        <Space.Compact block>
          <Form.Item name="entryType" label="入口形态" style={{ width: 170 }}>
            <Select options={[
              { value: 'none', label: '无入口' },
              { value: 'embed', label: 'iframe 嵌入(管理端)' },
              { value: 'zone', label: 'zone 路径分区(C端)' },
            ]} />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(p, c) => p.entryType !== c.entryType}>
            {({ getFieldValue }) => getFieldValue('entryType') === 'embed' && (
              <Form.Item name="embedUrl" label="嵌入地址(无 scope 的遗留服务)" style={{ flex: 1, marginLeft: 8 }}>
                <Input placeholder="有 Gateway scope 时由平台自动生成 /admin/{scope}/" />
              </Form.Item>
            )}
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(p, c) => p.entryType !== c.entryType}>
            {({ getFieldValue }) => getFieldValue('entryType') === 'zone' && (
              <Form.Item name="pathPattern" label="页面命名空间 pattern" rules={[
                { required: true, pattern: /^\/[^\s]*$/, message: '需 / 开头的命名空间 pattern,如 /activity/*' },
              ]} style={{ flex: 1, marginLeft: 8 }}>
                <Input placeholder="如 /activity/*,全域唯一" />
              </Form.Item>
            )}
          </Form.Item>
        </Space.Compact>
        <Space.Compact block>
          <Form.Item name="menuTitle" label="菜单标题" style={{ flex: 1 }}>
            <Input placeholder="缺省用服务名" />
          </Form.Item>
          <Form.Item name="menuIcon" label="菜单图标" style={{ flex: 1, marginLeft: 8 }}>
            <Input placeholder="antd 图标名,如 AppstoreOutlined" />
          </Form.Item>
          <Form.Item name="permCodes" label="入口权限码(任一命中)" style={{ flex: 1, marginLeft: 8 }}
            rules={[{ validator: (_, value) => {
              const codes = String(value || '').split(/[\n,]/).map((code) => code.trim()).filter(Boolean);
              if (!codes.length || codes.every((code) => /^[a-z][a-z0-9-]{0,49}:[a-z][a-z0-9-]{0,49}:[a-z][a-z0-9-]{0,49}$/.test(code))) return Promise.resolve();
              return Promise.reject(new Error('每行需填写具体三段权限码，如 order-service:product:read'));
            } }]}
            extra="每行一个权限码；任一命中即可显示应用入口。空=仅 ServiceOps 可见"
          >
            <Input.TextArea rows={2} placeholder={'order-service:order:read\norder-service:product:read'} />
          </Form.Item>
          <Form.Item name="permCode" hidden>
            <Input />
          </Form.Item>
          {/* 旧 permCode 继续保留在请求模型中，服务端会把多权限列表首项同步为兼容值。 */}
        </Space.Compact>
        <Space.Compact block>
          <Form.Item name="trustLevel" label="信任级别" style={{ width: 200 }}
            extra="代码提供方的可信程度,不是业务重要性">
            <Select options={TRUST_LEVEL_OPTIONS} />
          </Form.Item>
          <Form.Item name="grants" label="能力授权(grants)" style={{ flex: 1, marginLeft: 8 }}
            extra="该服务能访问哪些平台能力。与用户权限码是两套体系,服务的能力不能靠转发高权限用户 token 获得">
            <Select mode="multiple" allowClear placeholder="三方服务默认为空,每项能力都要显式授予"
              options={GRANT_OPTIONS} />
          </Form.Item>
        </Space.Compact>
        <Form.Item noStyle shouldUpdate={(p, c) => p.entryType !== c.entryType}>
          {({ getFieldValue }) => getFieldValue('entryType') === 'embed' && (
            <Form.Item name="parentKey" label="归到哪个菜单下"
              extra={hasChildren
                ? `${initial.key} 自己已有子菜单(${childKeys.join(', ')}),菜单只支持两层,不能再归到别人下面`
                : '选「顶层菜单」即不归组。选某条后本条会变成它的子菜单;父节点可以是没有嵌入地址的纯分组条目'}>
              <Select disabled={hasChildren} options={parentOptions} />
            </Form.Item>
          )}
        </Form.Item>
        <Form.Item name="enabled" label="启用(探测/入口/工具总开关)" valuePropName="checked">
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
};

const ServiceOps = () => {
  const [services, setServices] = useState([]);
  const [events, setEvents] = useState([]);
  const [registry, setRegistry] = useState([]);
  const [manifests, setManifests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // null=关 {}=新建 {key..}=编辑
  const timer = useRef(null);

  const load = useCallback(async () => {
    const [s, e, r, m] = await Promise.all([
      serviceOpsApi.status(), serviceOpsApi.events(30), serviceOpsApi.list(),
      serviceOpsApi.manifests(),
    ]);
    if (s.success) setServices(s.data || []);
    if (e.success) setEvents(e.data || []);
    if (r.success) setRegistry(r.data || []);
    if (m.success) setManifests(m.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    timer.current = setInterval(load, POLL_MS);
    return () => clearInterval(timer.current);
  }, [load]);

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        title={<Space><CloudServerOutlined />服务状态</Space>}
        extra={<Typography.Text type="secondary" style={{ fontSize: 12 }}>清单在"数据集合 / services-registry"维护,改完下一轮探测生效</Typography.Text>}
        loading={loading}
      >
        {services.length === 0
          ? <Empty description="注册清单为空或探测器未跑完第一轮" />
          : (
            <Row gutter={[16, 16]}>
              {services.map((s) => <Col key={s.key} xs={24} sm={12} lg={6}><ServiceCard s={s} /></Col>)}
            </Row>
          )}
      </Card>

      <Card
        title="服务登记(目录)"
        size="small"
        extra={
          <PermButton
            code="platform:service:write"
            what="登记/下线服务"
            type="primary"
            size="small"
            icon={<PlusOutlined />}
            onClick={() => setEditing({})}
          >
            登记服务
          </PermButton>
        }
      >
        <Table
          rowKey="key"
          size="small"
          dataSource={registry}
          pagination={false}
          columns={[
            { title: 'key', dataIndex: 'key', width: 130, render: (v) => <Typography.Text code>{v}</Typography.Text> },
            { title: '服务名', dataIndex: 'name', width: 180, ellipsis: true },
            { title: 'scope', dataIndex: 'scope', width: 120, render: (v) => v ? <Typography.Text code>{v}</Typography.Text> : '-' },
            { title: 'Gateway 版本', dataIndex: 'gatewayConfigVersion', width: 105, render: (v) => v || 1 },
            { title: 'API 根', dataIndex: 'baseUrl', width: 220, ellipsis: true },
            {
              title: '入口', dataIndex: 'entryType', width: 160,
              render: (v, row) => {
                // 标出归组关系:不显示的话,一条 embed 条目为什么没出现在顶层菜单里
                // 只能靠去数据库看 parent_key
                if (v === 'embed') return (
                  <Space size={4}>
                    <Tooltip title={row.embedUrl}><Tag color="blue">embed</Tag></Tooltip>
                    {row.parentKey && <Tooltip title={`归在 ${row.parentKey} 之下`}><Tag color="cyan">↳{row.parentKey}</Tag></Tooltip>}
                  </Space>
                );
                if (v === 'zone') return <Tooltip title={row.baseUrl}><Tag color="orange">zone {row.pathPattern}</Tag></Tooltip>;
                return <Typography.Text type="secondary">-</Typography.Text>;
              },
            },
            {
              title: '入口权限', dataIndex: 'permCodes', width: 220,
              render: (v, row) => {
                const codes = Array.isArray(v) && v.length ? v : (row.permCode ? [row.permCode] : []);
                return codes.length ? <Tooltip title={codes.join('\n')}><Typography.Text code>{codes.join(', ')}</Typography.Text></Tooltip> : '-';
              },
            },
            {
              // 三方标红:一眼能看出哪些服务是外部提供方,巡检时这是最该被注意的一列
              title: '信任', dataIndex: 'trustLevel', width: 90,
              render: (v) => {
                const level = v || 'first-party';
                const color = level === 'third-party' ? 'red' : level === 'second-party' ? 'orange' : 'blue';
                return <Tag color={color}>{level.replace('-party', '方')}</Tag>;
              },
            },
            {
              title: '授权', dataIndex: 'grants', width: 80,
              render: (v) => {
                const n = Array.isArray(v) ? v.length : 0;
                return n ? <Tooltip title={v.join('\n')}><Tag>{n} 项</Tag></Tooltip> : <Tag color="default">无</Tag>;
              },
            },
            { title: '工具', dataIndex: 'toolsPath', width: 70, render: (v) => (v ? <Tag color="purple">有</Tag> : '-') },
            {
              // installStatus 等字段后端 list() 早就透出了(toGovernanceEntry()),
              // 之前这里没渲染——运维只能靠等 60s reconcile loop 或者去看后端日志,
              // 看不到 partner-service/marketing-service 这类子应用的真实安装状态
              title: '安装', width: 150,
              render: (_, row) => {
                if (BUILTIN_CORE_SERVICE_KEYS.has(row.key)) return <Typography.Text type="secondary" style={{ fontSize: 12 }}>-</Typography.Text>;
                const status = row.installStatus || 'not_declared';
                const map = {
                  not_declared: { color: 'default', text: '未声明' },
                  pending: { color: 'default', text: '待处理' },
                  in_progress: { color: 'processing', text: '安装中' },
                  installed: { color: 'success', text: '已安装' },
                  failed: { color: 'error', text: '失败' },
                };
                const { color, text } = map[status] || map.not_declared;
                const tooltip = status === 'failed' && row.installError
                  ? row.installError
                  : status === 'installed' && row.installedAt
                    ? `${String(row.installedAt).replace('T', ' ').slice(0, 19)}`
                    : undefined;
                return (
                  <Space size={4}>
                    <Tooltip title={tooltip}><Tag color={color}>{text}</Tag></Tooltip>
                    {status === 'failed' && (
                      <PermButton
                        code="platform:service:write"
                        what="手动重装子应用"
                        size="small"
                        type="link"
                        confirm={{
                          title: `立即重装 ${row.key}?不等 60s 自动重试`,
                          onConfirm: async () => {
                            const res = await serviceOpsApi.retryInstall(row.key);
                            if (res.success) { message.success('已触发重装'); load(); }
                            else message.error(res.msg || '重装失败');
                          },
                        }}
                      >
                        重装
                      </PermButton>
                    )}
                  </Space>
                );
              },
            },
            { title: '启用', dataIndex: 'enabled', width: 60, render: (v) => <Badge status={v === false ? 'default' : 'success'} /> },
            {
              title: '操作', width: 120,
              render: (_, row) => {
                // Builtin_Core_Service 由配置声明管理,后端 upsert()/remove() 一律
                // 400——这里提前拦成禁用态+提示,不让运维填完整张表单才收到失败
                const isBuiltin = BUILTIN_CORE_SERVICE_KEYS.has(row.key);
                if (isBuiltin) {
                  return (
                    <Tooltip title="平台内置核心服务,由配置声明管理,不支持通过界面编辑/下线">
                      <Space>
                        <Button size="small" disabled>编辑</Button>
                        <Button size="small" danger disabled>下线</Button>
                      </Space>
                    </Tooltip>
                  );
                }
                return (
                  <Space>
                    <PermButton
                      code="platform:service:write"
                      what="登记/下线服务"
                      size="small"
                      onClick={() => setEditing(row)}
                    >
                      编辑
                    </PermButton>
                    <PermButton
                      code="platform:service:write"
                      what="登记/下线服务"
                      size="small"
                      danger
                      confirm={{
                        title: `下线 ${row.key}?探测/入口/工具一并移除`,
                        onConfirm: async () => {
                          const res = await serviceOpsApi.remove(row.key);
                          if (res.success) { message.success('已下线'); load(); }
                        },
                      }}
                    >
                      下线
                    </PermButton>
                  </Space>
                );
              },
            },
          ]}
          locale={{ emptyText: <Empty description="目录为空" /> }}
        />
      </Card>

      <RegistryModal
        open={!!editing}
        initial={editing}
        registry={registry}
        onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); load(); }}
      />

      <Card
        title="子应用自声明(manifest)"
        size="small"
        extra={
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            平台按固定路径 /.well-known/optimus-manifest 每 60s 拉一轮,拉不到不清现状
          </Typography.Text>
        }
      >
        <Table
          rowKey="key"
          size="small"
          dataSource={manifests}
          pagination={false}
          columns={[
            { title: 'key', dataIndex: 'key', width: 130, render: (v) => <Typography.Text code>{v}</Typography.Text> },
            {
              // 「有声明」与「拉得到」是两件事:拉取失败时现状**故意**留着不清,
              // 因为一份半年前的 manifest 被当成现状比拉不到更危险——所以
              // 这一列必须能表达「有声明,但最近一次拉失败了」这个中间态
              title: '声明', dataIndex: 'hasManifest', width: 150,
              render: (has, row) => {
                if (!row.probed) return <Tag>无 API 根</Tag>;
                if (!row.enabled) return <Tag>已停用</Tag>;
                if (has && row.error) return <Tag color="warning">有声明 · 拉取失败</Tag>;
                if (has) return <Tag color="success">有声明</Tag>;
                return <Tag color="default">未声明</Tag>;
              },
            },
            {
              title: '协议 / 指纹', width: 150,
              render: (_, row) => (row.hasManifest
                ? (
                  <Space size={4}>
                    <Tag>v{row.manifestVersion}</Tag>
                    <Tooltip title={row.fingerprint}>
                      <Typography.Text code style={{ fontSize: 12 }}>{row.fingerprint?.slice(0, 8)}</Typography.Text>
                    </Tooltip>
                  </Space>
                )
                : '-'),
            },
            {
              title: '声明的资源与动作',
              render: (_, row) => (row.resources.length === 0
                ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>-</Typography.Text>
                : (
                  <Space size={[4, 4]} wrap>
                    {row.resources.map((r) => (
                      <Tooltip key={r.resource} title={r.purpose || '(未写用途)'}>
                        <Tag style={{ marginInlineEnd: 0 }}>
                          {r.resource}:{r.actions.join('/')}
                        </Tag>
                      </Tooltip>
                    ))}
                  </Space>
                )),
            },
            {
              // 必须展示。没有展示,子应用作者会一直以为自己声明的 trustLevel /
              // grants 生效了——而那两个恰恰是最危险的两个:自称信任级别等于
              // 自己发信任凭证,自称 grants 等于自己给自己授权
              title: '声明了但被忽略', width: 190,
              render: (_, row) => (row.ignoredFields.length === 0
                ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>-</Typography.Text>
                : (
                  <Space size={[4, 4]} wrap>
                    {row.ignoredFields.map((f) => (
                      <Tooltip key={f.field} title={f.reason}>
                        <Tag color="warning" style={{ marginInlineEnd: 0 }}>{f.field}</Tag>
                      </Tooltip>
                    ))}
                  </Space>
                )),
            },
            {
              title: '待裁决', width: 230,
              render: (_, row) => (!row.pending
                ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>-</Typography.Text>
                : (
                  <Space size={4} wrap>
                    <Tooltip title={row.pendingFields.map((f) => `${f.field}: ${JSON.stringify(f.from)} → ${JSON.stringify(f.to)}`).join('\n')}>
                      <Tag color="warning">{row.pendingFields.length} 项变更</Tag>
                    </Tooltip>
                    {row.pendingFields.every((f) => f.field === 'permissions') && (
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>请检查角色授权</Typography.Text>
                    )}
                    {row.pendingFields.some((f) => f.field !== 'permissions') && <PermButton
                      code="platform:service:write"
                      what="裁决子应用 manifest"
                      size="small"
                      type="link"
                      confirm={{
                        title: `批准 ${row.key} 的 manifest 变更?`,
                        onConfirm: async () => {
                          const res = await serviceOpsApi.approveManifest(row.key);
                          if (res.success) { message.success('manifest 变更已批准'); load(); }
                          else message.error(res.msg || '批准失败');
                        },
                      }}
                    >批准</PermButton>}
                    {row.pendingFields.some((f) => f.field !== 'permissions') && <PermButton
                      code="platform:service:write"
                      what="裁决子应用 manifest"
                      size="small"
                      type="link"
                      danger
                      confirm={{
                        title: `拒绝 ${row.key} 的 manifest 变更?`,
                        onConfirm: async () => {
                          const res = await serviceOpsApi.rejectManifest(row.key);
                          if (res.success) { message.success('manifest 变更已拒绝'); load(); }
                          else message.error(res.msg || '拒绝失败');
                        },
                      }}
                    >拒绝</PermButton>}
                  </Space>
                )),
            },
            {
              title: '最近拉取', width: 160,
              render: (_, row) => {
                if (!row.fetchedAt && !row.failedAt) return <Typography.Text type="secondary" style={{ fontSize: 12 }}>未拉过</Typography.Text>;
                const ok = row.fetchedAt && !row.error;
                const at = (row.error ? row.failedAt : row.fetchedAt) || row.fetchedAt;
                return (
                  <Tooltip title={row.error ? `${row.error}\n${row.source || ''}` : row.source || ''}>
                    <Space direction="vertical" size={0}>
                      <Typography.Text style={{ fontSize: 12 }} type={ok ? undefined : 'danger'}>
                        {String(at).replace('T', ' ').slice(0, 19)}
                      </Typography.Text>
                      {row.error
                        ? <Typography.Text type="danger" style={{ fontSize: 11 }} ellipsis>{row.error}</Typography.Text>
                        : null}
                    </Space>
                  </Tooltip>
                );
              },
            },
          ]}
          locale={{
            emptyText: <Empty description="清单为空,或拉取器未跑完第一轮" />,
          }}
        />
      </Card>

      <Card title="最近事件" size="small">
        <Table
          rowKey="id"
          size="small"
          dataSource={events}
          pagination={false}
          columns={[
            { title: 'ID', dataIndex: 'id', width: 70 },
            { title: '时间', dataIndex: 'createdAt', width: 170, render: (v) => v?.replace('T', ' ').slice(0, 19) },
            { title: '来源', dataIndex: 'source', width: 130, render: (v) => <Tag>{v}</Tag> },
            { title: '类型', dataIndex: 'type', width: 190, render: (v) => <Typography.Text code>{v}</Typography.Text> },
            { title: '发起人', dataIndex: 'by', width: 90 },
            {
              title: '载荷', dataIndex: 'payload', ellipsis: true,
              render: (v) => (v ? <Typography.Text style={{ fontSize: 12 }}>{JSON.stringify(v)}</Typography.Text> : '-'),
            },
          ]}
          locale={{ emptyText: <Empty description="还没有事件(跑一次智能助理任务会产生 agent.run.finished)" /> }}
        />
      </Card>
    </Space>
  );
};

export default ServiceOps;
