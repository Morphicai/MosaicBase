## MODIFIED Requirements

### Requirement: 基础上下文与初始化明确

Shell SHALL 按宿主的显式调用和适配器配置建立 HTTP、存储及应用上下文；目录中存在的未使用能力不得被自动初始化。读取启动目录不依赖待加载的 HTTP SDK。应用身份、登录域、存储分区和用户凭据留在宿主或请求内。

#### Scenario: 替换基础http
- **WHEN** 可信平台发行启用了相容的 `mosaic.http`，宿主启动并请求依赖 HTTP 的 SDK
- **THEN** 启动读取不依赖该 HTTP SDK；随后成功提供该发布对应的 HTTP 实例和宿主上下文

#### Scenario: 无Auth组合
- **WHEN** 应用只消费公开内容能力和所需基础模块，目录也包含 Auth
- **THEN** 内容可用，而宿主没有自动初始化 Auth 或发起会话续期

### Requirement: Shell 统一页面导航

Shell SHALL 在 Browser 与 Node 通过 `mosaic.navigation` 暴露异步 href、hrefs 和 go。MosaicLink 仅需 to。以单个 / 开头的地址从当前挂载根解析，`mosaic://<入口名>/<路径>` 显式指定全站目标。组件和 SDK SHALL 共享解析结果，批量去重并输出真实 href。禁止全局拦截点击或将协议串交给浏览器处理。

#### Scenario: 首页与当前应用

- **WHEN** Shop 同时公开于 store.example.com/mall 与首选 shop.example.com，用户位于前者的 /mall/products/42
- **THEN** / 指向当前店面根，/orders 指向 /mall/orders，mosaic://shop/orders 指向首选店铺的 /orders，mosaic:// 与 mosaic:/// 等价回部署主站首页
- **AND** 当前挂载被覆盖或上下文缺失时，当前应用链接不可用且不能自动改走首选或主站

#### Scenario: 映射调整后继续操作旧页面

- **WHEN** 公开挂载地址与 Page Zone 不变，管理员把该挂载的目标子路径从旧前缀改为新前缀
- **THEN** 旧文档的当前挂载目标解析为不可用。新文档按新的前缀解析，主站首页和具名入口继续按现行目录解析

#### Scenario: 第三方与服务端使用

- **WHEN** 不同宿主在并发 SSR 请求或不同浏览器文档中解析重复目标和未知入口
- **THEN** 各上下文独立，重复目标在同批次内合并，返回与 Core 一致且按输入顺序排列的真实链接或 null。Browser go 对不可达项返回 false，Node 不执行跳转
- **AND** 传输或响应校验失败时 SDK 拒绝请求，组件不输出未解析地址

#### Scenario: 普通页面与协议边界

- **WHEN** 页面存在已解析菜单、原生链接、表单、外链、认证或支付回调、写请求
- **THEN** 保持各自协议，HTTPS 外链只经外链策略校验，普通链接和业务回调不进入 Mosaic 页面解析

#### Scenario: 拒绝歧义和敏感输入

- **WHEN** 地址带有凭据、端口、协议相对形式、`mosaic:///` 下的非根路径、非法编码、编码后可穿越的路径或未批准参数
- **THEN** 拒绝生成导航地址。仅接受主站根 `mosaic://`（等价接受 `mosaic:///`）、合法页面名、站内路径、既有 page 与 lang 参数和简单片段。未知协议不能触发命令或外部应用

#### Scenario: 导航契约分代

- **WHEN** 旧文档请求全站 /shop/orders，新文档在同一挂载请求 /orders，或送入未知版本
- **THEN** 原契约仍按全站逻辑路径解释，新契约明确使用当前挂载。拒绝未知版本，缓存与去重不得混淆两种语义
