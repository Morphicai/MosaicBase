import React, { useEffect, useState } from "react";
import { Alert, Card, Descriptions, Result, Spin, Statistic, Table, Typography } from "antd";
import { matches } from "@optimus/permission";
import "antd/dist/reset.css";
import "./style.css";

const GATE = "order-service:order:read";

function useEmbed() {
  const [state, setState] = useState({ status: "handshaking", context: null, error: null });
  useEffect(() => {
    const sdk = window.OptimusAdminEmbed;
    if (!sdk) return setState({ status: "error", context: null, error: "缺少 admin-embed.js" });
    const baseOrigin = document.referrer ? new URL(document.referrer).origin : "";
    if (!baseOrigin) return setState({ status: "error", context: null, error: "未检测到管理后台来源" });
    sdk.init({ baseOrigin }).then(
      (context) => setState({ status: "ready", context, error: null }),
      (error) => setState({ status: "error", context: null, error: error.message }),
    );
  }, []);
  return state;
}

async function request(path, token) {
  const response = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.code !== 200) throw new Error(body.msg || body.message || `请求失败(${response.status})`);
  return body.data;
}

function OrderPage({ token }) {
  const [state, setState] = useState({ loading: true, error: null, orders: [], stats: null });
  useEffect(() => {
    Promise.all([request("/admin/order/list?page=1&pageSize=20", token), request("/admin/order/stats", token)])
      .then(([list, stats]) => setState({ loading: false, error: null, orders: list?.list || [], stats }))
      .catch((error) => setState((prev) => ({ ...prev, loading: false, error: error.message })));
  }, [token]);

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
      { title: "产品", dataIndex: "productId" },
      { title: "金额", dataIndex: "amount", render: (value) => `¥${value ?? 0}` },
      { title: "状态", dataIndex: "status" },
      { title: "创建时间", dataIndex: "createDate" },
    ]} />
  </div>;
}

function App() {
  const auth = useEmbed();
  if (auth.status === "handshaking") return <div className="center"><Spin tip="正在与基座握手..." /></div>;
  if (auth.status === "error") return <Result status="warning" title="无法加载订单管理台" subTitle={auth.error} />;
  const perms = auth.context?.perms || [];
  if (!perms.some((held) => matches(held, GATE))) {
    return <Result status="403" title="没有权限" subTitle={`当前账号缺少 ${GATE}`} />;
  }
  return <OrderPage token={auth.context.token} />;
}

createRoot(document.getElementById("root")).render(<App />);
