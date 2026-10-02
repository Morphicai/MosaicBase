# Provider React 管理组件接入

> 2026-10-02 后续设计见 [认证供应商消费开发方案](AUTH_PROVIDER_CONSUMPTION_PLAN.md)：组件将承载接入/探测/外部引导，管理读写能力不再是前提。本文保留当前已实现设置组件的接口事实；目标 props 与实际代码在实施阶段统一更新。

当前实现是部署期可信组件注册，与父后台一起构建，不是独立部署或隔离的远程微应用。面板负责授权后的上游认证配置；平台用户、身份归属、Session 与 Realm 发布由原核心维护。

## 服务端

在已有 Provider Onboarding Manifest 中声明 `settings`：

```ts
settings: {
  panelKey: "example-auth",
  operations: [
    { key: "example.configure", label: "配置认证", requiredScopes: ["settings:write"] },
  ],
}
```

部署登记的 `ProviderManagementAdapter` 提供：

| 方法 | 返回/行为 |
| --- | --- |
| readSettings | revision、观察时间、安全 values 和方法版本；不得返回秘密 |
| validateSettingsChange | 白名单输入校验与安全差异，不能执行写入 |
| updateSettings | 仅更新已声明字段，管理 Token 在服务端使用 |
| prepareRuntimeCredential（可选） | 读取或按需创建固定项目的运行凭据，仅返回给服务端 Credential Store；不能返回到组件 |
| dashboardUrl | 当前固定项目的受控控制台链接，不携带授权材料 |

通过现有 Management Registry 的部署注册接入，复用 Credential Store。没有 read/validate/update 全套能力的 Provider 不能声明设置可编辑。当前 API 要求有效超级管理员；普通 API caller 不能通过组件声明提升权限。

## 前端

在 `pages/auth-console/providers/panel-registry.js` 进行部署期登记：

```jsx
providerPanels.register('example', 'example-auth', ExampleSettings);
```

可信组件接受：

- `integration`：固定来源标识、providerKind 与 publicConfig。
- `view`：服务端返回的脱敏设置、操作可用性、revision、观察时间。
- `onSubmit(operationKey, input)`：容器调用固定来源的预览，展示差异后保存并重新读取。
- `onDirtyChange(boolean)`：通知父应用未保存输入。
- `requestReauthorization()`：请求父应用启动已接入的管理授权。
- `busy`、`resetVersion`：提交状态及清理输入的信号。
- `locale`、`theme`：父应用展示上下文。

```jsx
function ExampleSettings({ view, onSubmit, onDirtyChange, busy }) {
  return <button disabled={busy} onClick={() => {
    onDirtyChange(true);
    void onSubmit('example.configure', { enabled: true });
  }}>预览修改</button>;
}
```

实际组件应提供表单校验、写入失败提示和 Secret 提交后清理。父应用调用 `onSaved` 重读来源与方法目录，不接受组件直接声明“已通过登录/已发布”。旧来源卸载后迟到读取不更新新来源。

第一批 Supabase 组件提供运行凭据自动准备、Google 和固定业务回调；其他方式使用供应商后台入口，返回后同步。组件不直接访问 Supabase Management API，也不获得其 OAuth Token。

## 当前限制

组件运行在父应用的 JS 环境中，仅登记可信代码。第一版保持少量具体组件，不提供通用表单生成引擎、独立前端包部署或任意远程代码加载。当前实现与真实验收边界见 [验收记录](AUTH_PROVIDER_MANAGEMENT_ACCEPTANCE_2026-10-02.md)。

`runtime.prepare` 通过同一 preview/update 接口提交空对象，不由浏览器提供 Key 或项目。创建所需 Secrets Write 不足时返回具体 Scope，容器提供原来源重新授权。父应用收到结果后重读共享凭据与原 Google 草稿；配置通过仍不等于登录验证或发布。
