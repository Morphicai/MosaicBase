## ADDED Requirements

### Requirement: Shell 统一页面导航

Shell SHALL 在 Browser 和 Node 提供可通过 MF 加载的 platform.navigation 能力，暴露异步 href、hrefs 和 go。全站逻辑路径默认跨应用解析，local 路径相对于当前应用入口。默认链接组件 SHALL 使用同一能力输出真实 href。平台 SHALL 支持批量解析与请求内去重，禁止通过全局点击拦截改写普通链接。

#### Scenario: 首页与当前应用

- **WHEN** Shop 挂载在 store.example.com/mall
- **THEN** 全站 / 指向部署主站，local / 指向当前商店根，local /orders 指向该挂载下的订单。缺少可靠上下文或目标被截获时不生成 local 地址。

#### Scenario: 第三方与服务端使用

- **WHEN** 外部应用通过 Shell 取得导航 SDK，或服务端批量生成链接
- **THEN** 结果与 Core 同源并按输入顺序返回。不可达项为 null，浏览器 go 仅对可达目标执行导航。Node 不执行跳转。请求失败不得把逻辑路径直接当作当前域 href。

#### Scenario: 普通页面与协议边界

- **WHEN** 使用已解析菜单、普通外链、认证、支付回调或写请求
- **THEN** 保留原协议语义，不将这些地址送入公开链接解析器。
