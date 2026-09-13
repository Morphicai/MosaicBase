import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Alert, Card, Result, Spin, Tabs, Typography } from "antd";
import { matches } from "@optimus/permission";
import "antd/dist/reset.css";
import "./style.css";

const GATE = "marketing-service:activity:read";

function useEmbed() {
  const [state, setState] = useState({ status: "handshaking", context: null, error: null });
  useEffect(() => {
    const sdk = window.OptimusAdminEmbed;
    if (!sdk) return setState({ status: "error", error: "缺少 admin-embed.js" });
    // 子应用与管理基座通常是不同 origin；握手目标必须取 iframe 的 referrer，
    // 不能用 window.location.origin，否则消息会发回子应用自己而不是基座。
    const baseOrigin = document.referrer ? new URL(document.referrer).origin : "";
    if (!baseOrigin) return setState({ status: "error", error: "未检测到基座来源，本页需要从管理后台 embed 入口打开" });
    sdk.init({ baseOrigin }).then(
      (context) => setState({ status: "ready", context, error: null }),
      (error) => setState({ status: "error", error: error.message }),
    );
  }, []);
  return state;
}

function PageCard({ title, description }) {
  return <Card title={title}><Typography.Paragraph>{description}</Typography.Paragraph><Alert type="info" showIcon message="营销模块已接入，业务页面将在模块迁移后填充" /></Card>;
}

function App() {
  const auth = useEmbed();
  if (auth.status === "handshaking") return <div className="center"><Spin tip="正在与基座握手..." /></div>;
  if (auth.status === "error") return <Result status="warning" title="无法加载营销管理台" subTitle={auth.error} />;
  const perms = auth.context?.perms || [];
  if (!perms.some((held) => matches(held, GATE))) return <Result status="403" title="没有权限" subTitle={`当前账号缺少 ${GATE}`} />;
  return <div className="app"><Typography.Title level={4}>营销服务</Typography.Title><Tabs items={[
    { key: "activity", label: "活动管理", children: <PageCard title="活动管理" description="创建、编辑和发布营销活动。"/> },
    { key: "appointment", label: "预约留资", children: <PageCard title="预约留资" description="查看预约与客户留资记录。"/> },
    { key: "reward", label: "奖励发放", children: <PageCard title="奖励发放" description="查看奖励发放流水与状态。"/> },
  ]}/></div>;
}

createRoot(document.getElementById("root")).render(<App />);
