import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Alert, Button, Card, Descriptions, Form, Input, InputNumber, Result, Select, Spin, Statistic, Table, Tag, Typography, message } from "antd";
import { matches } from "@mosaic-base/permission";
import "antd/dist/reset.css";
import "./style.css";

const ORDER_READ = "order-service:order:read";
const ORDER_WRITE = "order-service:order:write";
const PRODUCT_READ = "order-service:product:read";
const PRODUCT_WRITE = "order-service:product:write";

function hasPermission(perms, required) {
  return perms.some((held) => matches(held, required));
}

function useEmbed() {
  const [state, setState] = useState({ status: "handshaking", context: null, error: null });
  useEffect(() => {
    const sdk = window.OptimusAdminEmbed;
    if (!sdk) return setState({ status: "error", context: null, error: "缺少 admin-embed.js" });
    const baseOrigin = new URL(document.baseURI).origin;
    if (!baseOrigin) return setState({ status: "error", context: null, error: "未检测到管理后台来源" });
    const stopToken = sdk.onTokenRefresh(token => setState(prev => ({ ...prev, context: prev.context ? { ...prev.context, token } : null })));
    const stopContext = sdk.onContextChange(context => setState(prev => ({ ...prev, context: prev.context ? { ...prev.context, ...context } : null })));
    sdk.init({ baseOrigin, timeoutMs: 10000 }).then(
      (context) => setState({ status: "ready", context, error: null }),
      (error) => setState({ status: "error", context: null, error: error.message }),
    );
    return () => { stopToken(); stopContext(); };
  }, []);
  return state;
}

async function request(path, token, options = {}) {
  const headers = { Authorization: `Bearer ${token}`, ...(options.body ? { "Content-Type": "application/json" } : {}) };
  const response = await fetch(new URL(path.replace(/^\/admin\/order\//, ""), document.baseURI), { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.code !== 200) throw new Error(body.msg || body.message || `请求失败(${response.status})`);
  return body.data;
}

function OrderPage({ token, canWrite }) {
  const [state, setState] = useState({ loading: true, error: null, orders: [], stats: null });
  const load = async () => {
    try {
      const [list, stats] = await Promise.all([request("/admin/order/list?page=1&pageSize=20", token), request("/admin/order/stats", token)]);
      setState({ loading: false, error: null, orders: list?.items || [], stats });
    } catch (error) {
      setState((prev) => ({ ...prev, loading: false, error: error.message }));
    }
  };
  useEffect(() => {
    load();
  }, [token]);

  const retry = async (orderNo) => {
    try {
      await request(`/admin/order/${orderNo}/fulfillment/retry`, token, { method: "POST" });
      message.success("履约已重试");
      await load();
    } catch (error) {
      message.error(error.message);
    }
  };

  if (state.loading) return <div className="center"><Spin tip="正在加载订单..." /></div>;
  if (state.error) return <Alert type="error" showIcon message="订单数据加载失败" description={state.error} />;

  return <div className="app">
    <Typography.Title level={4}>订单管理</Typography.Title>
    <div className="stats">
      <Card><Statistic title="订单总数" value={state.stats?.totalOrders ?? 0} /></Card>
      <Card><Statistic title="待支付" value={state.stats?.pendingOrders ?? 0} /></Card>
      <Card><Statistic title="已支付" value={state.stats?.paidOrders ?? 0} /></Card>
    </div>
    <Table rowKey="orderNo" dataSource={state.orders} pagination={false} columns={[
      { title: "订单号", dataIndex: "orderNo" },
      { title: "用户 UID", dataIndex: "uid" },
      { title: "商品", dataIndex: "productId" },
      { title: "金额", dataIndex: "amount", render: (value) => `¥${value ?? 0}` },
      { title: "支付渠道", dataIndex: "payType", render: (value) => value || "-" },
      { title: "状态", dataIndex: "status" },
      { title: "履约", dataIndex: ["fulfillment", "status"], render: (value) => value || "未处理" },
      { title: "创建时间", dataIndex: "createDate" },
      { title: "操作", render: (_, record) => record.fulfillment?.status === "failed" && canWrite
        ? <Button type="link" onClick={() => retry(record.orderNo)}>重试履约</Button>
        : null },
    ]} />
  </div>;
}

const EMPTY_PRODUCT = {
  productCode: "",
  productName: "",
  productType: "service",
  price: 0,
  originalPrice: 0,
  currency: "CNY",
  fulfillmentKey: "",
  description: "",
  status: "inactive",
};

function ProductPage({ token, canWrite }) {
  const [state, setState] = useState({ loading: true, error: null, products: [] });
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const load = async () => {
    try {
      const data = await request("/admin/order/products?page=1&pageSize=100", token);
      setState({ loading: false, error: null, products: data?.items || [] });
    } catch (error) {
      setState({ loading: false, error: error.message, products: [] });
    }
  };

  useEffect(() => { load(); }, [token]);

  const openEditor = (product) => {
    setEditing(product || EMPTY_PRODUCT);
    form.setFieldsValue(product || EMPTY_PRODUCT);
  };

  const save = async (values) => {
    setSaving(true);
    try {
      const path = editing?.id ? `/admin/order/products/${editing.id}` : "/admin/order/products";
      const method = editing?.id ? "PUT" : "POST";
      const payload = { ...values };
      // productCode 是创建时的稳定标识，UpdateProductDto 不接受它，避免编辑时误改。
      if (editing?.id) {
        delete payload.productCode;
        delete payload.status;
      }
      await request(path, token, { method, body: JSON.stringify(payload) });
      message.success(editing?.id ? "商品已更新" : "商品已创建");
      setEditing(null);
      await load();
    } catch (error) {
      message.error(error.message);
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (product, status) => {
    try {
      await request(`/admin/order/products/${product.id}/status`, token, { method: "PATCH", body: JSON.stringify({ status }) });
      message.success(status === "active" ? "商品已上架" : "商品已下架");
      await load();
    } catch (error) {
      message.error(error.message);
    }
  };

  if (state.loading) return <div className="center"><Spin tip="正在加载商品..." /></div>;
  if (state.error) return <Alert type="error" showIcon message="商品目录加载失败" description={state.error} />;

  if (editing) return <div className="app">
    <Button onClick={() => setEditing(null)} style={{ marginBottom: 16 }}>返回商品列表</Button>
    <Typography.Title level={4}>{editing.id ? "编辑商品" : "新建商品"}</Typography.Title>
    <Form form={form} layout="vertical" onFinish={save} initialValues={editing} disabled={!canWrite}>
      <Form.Item name="productCode" label="商品代码" rules={[{ required: true }]}>
        <Input disabled={Boolean(editing.id)} />
      </Form.Item>
      <Form.Item name="productName" label="商品名称" rules={[{ required: true }]}><Input /></Form.Item>
      <Form.Item name="productType" label="商品类型" rules={[{ required: true }]}><Input /></Form.Item>
      <Form.Item name="price" label="售价" rules={[{ required: true }]}><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item>
      <Form.Item name="originalPrice" label="原价"><InputNumber min={0} precision={2} style={{ width: "100%" }} /></Form.Item>
      <Form.Item name="currency" label="货币"><Input maxLength={3} /></Form.Item>
      <Form.Item name="fulfillmentKey" label="履约处理器" rules={[{ required: true }]}><Input /></Form.Item>
      <Form.Item name="description" label="描述"><Input.TextArea rows={3} /></Form.Item>
      {!editing.id && <Form.Item name="status" label="初始状态"><Select options={[{ value: "inactive", label: "下架" }, { value: "active", label: "上架" }]} /></Form.Item>}
      {canWrite && <Button type="primary" htmlType="submit" loading={saving}>保存</Button>}
    </Form>
  </div>;

  return <div className="app">
    <div className="page-header">
      <Typography.Title level={4}>商品目录</Typography.Title>
      {canWrite && <Button type="primary" onClick={() => openEditor()}>新建商品</Button>}
    </div>
    <Alert message="商品价格由订单服务保存并决定，客户端提交的金额不会覆盖商品目录价格。" type="info" showIcon style={{ marginBottom: 16 }} />
    <Table rowKey="id" dataSource={state.products} pagination={false} columns={[
      { title: "商品代码", dataIndex: "productCode" },
      { title: "名称", dataIndex: "productName" },
      { title: "售价", dataIndex: "price", render: (value, record) => `${record.currency} ${Number(value).toFixed(2)}` },
      { title: "状态", dataIndex: "status", render: (value) => <Tag color={value === "active" ? "green" : "default"}>{value === "active" ? "上架" : "下架"}</Tag> },
      { title: "履约处理器", dataIndex: "fulfillmentKey" },
      { title: "版本", dataIndex: "version" },
      { title: "操作", render: (_, record) => <span className="actions">
        {canWrite && <Button type="link" onClick={() => openEditor(record)}>编辑</Button>}
        {canWrite && <Button type="link" onClick={() => setStatus(record, record.status === "active" ? "inactive" : "active")}>
          {record.status === "active" ? "下架" : "上架"}
        </Button>}
      </span> },
    ]} />
  </div>;
}

function App() {
  const auth = useEmbed();
  const [view, setView] = useState("orders");
  useEffect(() => {
    if (auth.status !== "ready") return;
    const perms = auth.context?.perms || [];
    setView(hasPermission(perms, PRODUCT_READ) && !hasPermission(perms, ORDER_READ) ? "products" : "orders");
  }, [auth.status, auth.context]);
  if (auth.status === "handshaking") return <div className="center"><Spin tip="正在与基座握手..." /></div>;
  if (auth.status === "error") return <Result status="warning" title="无法加载订单服务管理台" subTitle={auth.error} />;
  const perms = auth.context?.perms || [];
  const canOrder = hasPermission(perms, ORDER_READ);
  const canProduct = hasPermission(perms, PRODUCT_READ);
  const canProductWrite = hasPermission(perms, PRODUCT_WRITE);
  const canOrderWrite = hasPermission(perms, ORDER_WRITE);
  const activeView = canOrder ? view : "products";
  if (!canOrder && !canProduct) {
    return <Result status="403" title="没有权限" subTitle={`需要 ${ORDER_READ} 或 ${PRODUCT_READ}`} />;
  }
  return <>
    <div className="nav-tabs">
      {canOrder && <Button type={activeView === "orders" ? "primary" : "default"} onClick={() => setView("orders")}>订单管理</Button>}
      {canProduct && <Button type={activeView === "products" ? "primary" : "default"} onClick={() => setView("products")}>商品目录</Button>}
    </div>
    {activeView === "products" && canProduct ? <ProductPage token={auth.context.token} canWrite={canProductWrite} /> : <OrderPage token={auth.context.token} canWrite={canOrderWrite} />}
  </>;
}

createRoot(document.getElementById("root")).render(<App />);
