# 自定义登录组件示例

`server.ts` 是服务端入口：`createExampleLoginDriver(verify)` 注入真实的供应商验证函数，返回由适配器管理 prepare/authenticate 动作的 Driver。它只返回 VerifiedExternalIdentity，平台负责 RCAM 与 Session。

`ExampleLogin.tsx` 是前端入口：使用自己的 state 管理交互，通过 bridge 执行动作，将短期完成票据交给 onReady。组件不接触平台发起端 token，也不声明平台 userId。

Portal 开发示例页面：`/examples/auth-custom-ui`。组件在本地 registry 注册；只有 Realm 的公开方法实际声明 `mode: custom-ui, ui: { componentKey: 'example-login' }` 时才使用它。生产隔离沿用现有 /examples 策略。

测试中注入确定性的 verifier，不能把它当作真实供应商认证能力。发布自己的扩展时，将 server/react 做成独立入口；注册 Runtime Driver 和 Config Adapter，通过现有部署 allowlist 控制。Manifest runtimeMethods 和 describePublicMethod 均声明当前三种 mode，custom-ui 的 begin 返回同一 componentKey。供应商 Token 与密钥仅存在服务端。

完整技术方案见 [三种接入方式](../../docs/AUTH_LOGIN_MODES_DESIGN.md)。
