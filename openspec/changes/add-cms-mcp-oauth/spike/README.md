# 阶段 0 Spike：依赖兼容性验证

**日期**：2026-12-06  
**结果**：✅ 通过

## 验证项

| 项 | 结果 | 证据 |
|---|---|---|
| 版本锁定 | ✅ | `oidc-provider@9.16.0`、`@modelcontextprotocol/sdk@1.32.2` |
| CJS 兼容 | ✅ | `require('oidc-provider')`、`require('@modelcontextprotocol/sdk/server')` 正常 |
| ESM 导入 | ✅ | `import { Provider } from 'oidc-provider'` 正常 |
| Express 集成 | ✅ | `Provider.callback()` 可用；MCP SDK 的 `StreamableHTTPServerTransport` 可用 |
| 初始化 | ✅ | 两个库都可正常初始化 |
| 许可证 | ✅ | 两个库都是 MIT |

## 关键发现

1. **PKCE 是默认行为**：`features.pkce` 不是有效配置项，PKCE 是默认行为（不需要配置）
2. **CJS 兼容**：两个库都支持 CJS（`require`）和 ESM（`import`）
3. **Express 集成**：`Provider.callback()` 可挂 Express；MCP SDK 的 `StreamableHTTPServerTransport` 可独立使用
4. **NestJS 集成**：需通过 Express 中间件挂载（`app.use()`）

## 下一步

开始阶段 1：node-oidc-provider 集成（存储 Adapter + 登录页 + jwks + client 校验 + 生命周期）。
