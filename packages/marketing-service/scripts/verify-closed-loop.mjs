#!/usr/bin/env node
/**
 * marketing-service 真实多进程闭环验证。
 *
 * 覆盖：
 *   A. 基础边界：health / manifest / 公开预约统计 / 未认证管理端拒绝
 *   B. C 端：注册、登录、预约创建、预约状态、自己的奖励流水
 *   C. 管理端：活动列表、预约列表、奖励流水列表
 *   D. 交叉一致性：管理端能读到 C 端刚创建的同一条预约记录
 *
 * 这不是 mock 测试：optimus-api 与 marketing-service 必须是两个真实运行中的进程。
 * 管理员密码、数据库密码只从环境变量读取，不写入脚本；临时 C 端账号和预约记录
 * 会在 finally 中清理。
 *
 * 用法：
 *   DATABASE_PASSWORD=... ADMIN_PASSWORD=... node scripts/verify-closed-loop.mjs
 */
import mysql from "mysql2/promise";

const GATEWAY = (process.env.OPTIMUS_GATEWAY_URL || "http://127.0.0.1:8084")
    .replace(/\/api\/?$/, "")
    .replace(/\/$/, "");
const API = `${GATEWAY}/api`;
const PUBLIC = `${API}/marketing`;
const ADMIN = `${GATEWAY}/admin/marketing`;
const INTERNAL = `${GATEWAY}/internal/marketing`;
const failures = [];

const need = (key) => {
    const value = process.env[key];
    if (!value) {
        console.error(`✗ 缺少环境变量 ${key}。脚本不内置凭据。`);
        process.exit(2);
    }
    return value;
};

const json = async (response) => {
    const text = await response.text();
    try {
        return JSON.parse(text);
    } catch {
        return { __rawText: text, __status: response.status };
    }
};

const assert = (condition, label, detail) => {
    if (condition) {
        console.log(`✓ ${label}`);
        return true;
    }
    failures.push(label);
    console.error(`✗ ${label}${detail ? ` — ${JSON.stringify(detail)}` : ""}`);
    return false;
};

const isOkStatus = (status) => status === 200 || status === 201;

async function main() {
    const adminPassword = need("ADMIN_PASSWORD");
    const databasePassword = need("DATABASE_PASSWORD");
    const stamp = Date.now().toString(36);
    const clientUsername = `mk${stamp}`;
    const clientPassword = `C${stamp}Aa9!`;
    const phone = `139${String(Date.now()).slice(-8)}`;
    const appointmentTime = new Date().toISOString();
    let appointmentId;
    let db;

    try {
        db = await mysql.createConnection({
            host: process.env.DATABASE_HOST || "localhost",
            port: Number(process.env.DATABASE_PORT || 3306),
            user: process.env.DATABASE_USER || "root",
            password: databasePassword,
            database: process.env.DATABASE_NAME || "optimus",
        });

        console.log("== A. 基础边界 ==");
        {
            const response = await fetch(`${INTERNAL}/health`);
            const body = await json(response);
            assert(response.status === 200 && body.status === "ok", "health");
        }
        {
            const response = await fetch(`${INTERNAL}/.well-known/optimus-manifest`);
            const body = await json(response);
            assert(response.status === 200 && body.manifestVersion === 1 && body.permissions?.activity, "manifest");
        }
        {
            const response = await fetch(`${PUBLIC}/appointment/stats`);
            const body = await json(response);
            assert(response.status === 200 && body.code === 200, "公开预约统计");
        }
        {
            const response = await fetch(`${ADMIN}/activity`);
            assert(response.status === 401, "未认证管理端接口拒绝");
        }

        console.log("== B. C 端闭环 ==");
        {
            const response = await fetch(`${API}/client-user/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: clientUsername, password: clientPassword }),
            });
            const body = await json(response);
            assert(isOkStatus(response.status) && body.code === 200, "C 端注册", body);
        }

        let clientCookie = "";
        {
            const response = await fetch(`${API}/client-user/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: clientUsername, password: clientPassword }),
            });
            const body = await json(response);
            clientCookie = (response.headers.get("set-cookie") || "")
                .split(/,(?=[^;]+?=)/)
                .map((value) => value.split(";")[0])
                .filter(Boolean)
                .join("; ");
            if (!clientCookie && body?.data?.tokens?.accessToken) {
                clientCookie = `clientAccessToken=${body.data.tokens.accessToken}`;
            }
            assert(
                isOkStatus(response.status) && body.code === 200 && clientCookie.includes("clientAccessToken="),
                "C 端登录",
            );
        }

        {
            const response = await fetch(`${PUBLIC}/appointment/create`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Cookie: clientCookie },
                body: JSON.stringify({
                    phone,
                    stage: "closed-loop",
                    channel: "automated-test",
                    appointmentTime,
                    extraField1: "marketing-service smoke",
                }),
            });
            const body = await json(response);
            appointmentId = body?.data?.id;
            assert(isOkStatus(response.status) && body.code === 200 && appointmentId, "C 端预约创建", body);
        }
        {
            const response = await fetch(`${PUBLIC}/appointment/status?phone=${phone}`, {
                headers: { Cookie: clientCookie },
            });
            const body = await json(response);
            assert(response.status === 200 && body.code === 200 && body.data?.hasAppointment === true, "C 端预约状态回读", body);
        }
        {
            const response = await fetch(`${PUBLIC}/reward-claim-record/my`, { headers: { Cookie: clientCookie } });
            const body = await json(response);
            assert(response.status === 200 && body.code === 200 && Array.isArray(body.data?.items), "C 端奖励流水查询", body);
        }

        console.log("== C. 管理端闭环 ==");
        let adminToken = "";
        {
            const response = await fetch(`${API}/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    account: process.env.ADMIN_ACCOUNT || "admin",
                    password: adminPassword,
                    captchaId: "marketing-smoke",
                    verifyCode: "0000",
                }),
            });
            const body = await json(response);
            adminToken = body?.data?.accessToken || "";
            if (adminToken && !adminToken.startsWith("Bearer ")) adminToken = `Bearer ${adminToken}`;
            assert(isOkStatus(response.status) && body.code === 200 && adminToken, "管理端登录");
        }
        const adminHeaders = { Authorization: adminToken };
        {
            const response = await fetch(`${ADMIN}/activity?page=1&pageSize=10`, { headers: adminHeaders });
            const body = await json(response);
            assert(response.status === 200 && body.code === 200, "管理端活动列表", body);
        }
        {
            const response = await fetch(`${ADMIN}/appointment/list?page=1&pageSize=10&phone=${phone}`, {
                headers: adminHeaders,
            });
            const body = await json(response);
            assert(
                response.status === 200 && body.code === 200 && body.data?.items?.some((item) => item.phone === phone),
                "管理端预约列表读到 C 端数据",
                body,
            );
        }
        {
            const response = await fetch(`${ADMIN}/reward-claim-record?page=1&pageSize=10`, { headers: adminHeaders });
            const body = await json(response);
            assert(
                response.status === 200 && body.code === 200 && Array.isArray(body.data?.items),
                "管理端奖励流水列表",
                body,
            );
        }
    } finally {
        // 只清理本脚本创建的预约与客户端账号，不触碰存量业务数据。
        if (db) {
            if (appointmentId) await db.execute("DELETE FROM op_biz_appointment WHERE id = ?", [appointmentId]);
            await db.execute("DELETE FROM op_biz_client_user WHERE username = ?", [clientUsername]);
            await db.end();
        }
    }

    if (failures.length) {
        console.error(`marketing-service 闭环失败 ${failures.length} 项: ${failures.join(", ")}`);
        process.exit(1);
    }
    console.log("marketing-service closed-loop passed");
}

await main();
