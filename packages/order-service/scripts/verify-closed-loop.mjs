#!/usr/bin/env node
/**
 * order-service 真实多进程闭环 smoke。
 *
 * 默认只走不写业务数据的边界验证；完整下单/支付成功/管理查询需要通过
 * ORDER_ADMIN_TOKEN 或后续接入合成账号后执行，避免脚本在开发库留下订单。
 *
 * 必须同时运行：optimus-api、optimus-next、order-service。
 */
const API = process.env.OPTIMUS_API_URL || "http://127.0.0.1:8084/api";
const NEXT = process.env.OPTIMUS_NEXT_URL || "http://127.0.0.1:8086/api";
const SERVICE = process.env.ORDER_SERVICE_URL || "http://127.0.0.1:8104";
const GATEWAY = process.env.OPTIMUS_GATEWAY_URL || "http://127.0.0.1:8084";
const failures = [];

const json = async (response) => {
  const text = await response.text();
  try { return JSON.parse(text); } catch { return { raw: text }; }
};
const assert = (condition, label, detail) => {
  if (condition) console.log(`✓ ${label}`);
  else { failures.push(label); console.error(`✗ ${label}`, detail || ""); }
};

async function main() {
  console.log("== A. order-service 基础与 manifest ==");
  const health = await fetch(`${SERVICE}/health`);
  const healthBody = await json(health);
  assert(health.status === 200 && healthBody.status === "ok", "order-service health");

  const manifest = await fetch(`${SERVICE}/.well-known/optimus-manifest`);
  const manifestBody = await json(manifest);
  assert(
    manifest.status === 200 && manifestBody.manifestVersion === 1 &&
      manifestBody.permissions?.order?.actions?.read &&
      manifestBody.permissions?.order?.actions?.write &&
      manifestBody.permissions?.product?.actions?.read &&
      manifestBody.permissions?.product?.actions?.write,
    "order-service manifest",
    manifestBody,
  );
  const adminPage = await fetch(`${GATEWAY}/admin/order/`);
  assert(adminPage.status === 200, "订单管理 embed 静态页");

  console.log("== B. C 端动态分流 ==");
  const products = await fetch(`${NEXT}/order/products`);
  const productsBody = await json(products);
  assert(
    products.status === 200 && productsBody.code === 200 &&
      Array.isArray(productsBody.data?.products) && productsBody.data.products.every((product) =>
        product.id && typeof product.price === "number" && product.currency),
    "products 经 optimus-next 分流并返回目录价格",
    productsBody,
  );

  const oldApi = await fetch(`${API}/biz/order/products`);
  assert(oldApi.status === 404, "optimus-api 不再承载 order 路由");

  const clientList = await fetch(`${NEXT}/biz/order/list`);
  assert(clientList.status === 401, "C 端订单列表无 token 拒绝");

  console.log("== C. 管理端与支付回调边界 ==");
  const adminList = await fetch(`${GATEWAY}/admin/order/list`);
  assert(adminList.status === 401, "订单管理接口无 admin token 拒绝");
  const adminProducts = await fetch(`${GATEWAY}/admin/order/products`);
  assert(adminProducts.status === 401, "商品管理接口无 admin token 拒绝");
  const payWithoutAuth = await fetch(`${NEXT}/order/synthetic-order/pay`, { method: "POST" });
  assert(payWithoutAuth.status === 401, "发起支付接口无 client token 拒绝");

  const now = Math.floor(Date.now() / 1000).toString();
  const callback = await fetch(`${NEXT}/order/payment-callback?provider=mock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      orderNo: "synthetic-order",
      uid: "synthetic-user",
      amount: 1,
      payTime: new Date().toISOString(),
      sign: "invalid-signature",
      timestamp: now,
    }),
  });
  assert([400, 401].includes(callback.status), "支付回调路径已分流且拒绝无效签名/配置");

  if (process.env.ORDER_ADMIN_TOKEN) {
    const headers = { Authorization: `Bearer ${process.env.ORDER_ADMIN_TOKEN}` };
    const response = await fetch(`${GATEWAY}/admin/order/list?page=1&pageSize=10`, { headers });
    const body = await json(response);
    assert(response.status === 200 && body.code === 200, "管理端订单查询", body);
  } else {
    console.log("· 跳过有状态管理端查询：未提供 ORDER_ADMIN_TOKEN");
  }

  if (failures.length) {
    console.error(`order-service smoke 失败 ${failures.length} 项: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("order-service closed-loop smoke passed");
}

await main();
