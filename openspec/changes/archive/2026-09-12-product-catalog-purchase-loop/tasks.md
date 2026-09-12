## 1. 商品目录数据层

- [x] 1.1 新增 `ProductEntity` 与商品字段：稳定 `productCode`、名称、描述、价格、原价、货币、状态、版本、`fulfillmentKey`、受控 metadata、内置标记和时间字段
- [x] 1.2 新增商品表 migration，并保证 `product_code` 唯一、价格非负、状态可查询；不提供物理删除
- [x] 1.3 将当前三个演示商品写入 seed，明确映射到可用的 fulfillment key，修正商品 ID 与 handler ID 不一致
- [x] 1.4 为 `op_biz_order` 增加 `product_snapshot` JSON 字段，并更新 fresh schema 与 existing migration
- [x] 1.5 编写目录一致性检查：active 商品必须有已注册的 fulfillment handler

## 2. 商品目录 API

- [x] 2.1 实现 `ProductCatalogService`，提供按 code 查询、分页查询、创建和编辑
- [x] 2.2 实现公开商品列表，只返回 active 商品和客户端需要的字段
- [x] 2.3 实现管理端商品列表、创建、编辑和上下架接口
- [x] 2.4 为商品接口接入 `order-service:product:read/write` 权限，并确保只读管理员不能写
- [x] 2.5 校验商品代码不可修改、重复代码拒绝、价格非负、上下架状态转换合法
- [x] 2.6 上架前校验 fulfillment key；没有履约 handler 的商品不得 active

## 3. 履约注册与幂等

- [x] 3.1 新增 `IProductFulfillmentHandler` 与 `ProductFulfillmentRegistry`，按 fulfillment key 注册和分发
- [x] 3.2 将现有内置 handler 迁移为 fulfillment key，确保三个 seed 商品均能找到正确 handler
- [x] 3.3 新增 `OrderFulfillmentEntity` 与 `op_biz_order_fulfillment` 表，按 orderNo 唯一记录履约状态、尝试次数、错误和时间
- [x] 3.4 实现履约服务：首次支付成功创建/执行履约记录，重复调用不得重复成功履约
- [x] 3.5 履约成功、失败和找不到 handler 均写入 `OrderEventService`
- [x] 3.6 实现失败履约的受控重试，不允许把 paid 订单改回 pending
- [x] 3.7 确认 handler 返回的成功语义真实可验证；演示 handler 明确标注为 demo，不冒充真实外部权益发放

## 4. 订单购买流程

- [x] 4.1 创建订单时只允许 active 商品，使用数据库价格，不信任客户端 amount/name/fulfillment 字段
- [x] 4.2 创建订单时保存商品快照和当时的 fulfillment key；改价/改名/下架不影响历史订单
- [x] 4.3 新增 `POST /biz/order/:orderNo/pay`，校验订单归属和 pending 状态后调用 `PaymentProviderRegistry.createPayment`
- [x] 4.4 支付凭证返回 providerCode、providerOrderNo、paymentUrl、状态和过期时间等统一字段
- [x] 4.5 支付创建、回调、查询、重复通知和状态变化均由订单系统记录事件，不允许 provider 自行改变订单
- [x] 4.6 支付确认成功后只允许 pending → paid，校验用户、金额和 provider 一致
- [x] 4.7 paid 后触发幂等履约；重复回调只记录事件，不重复履约
- [x] 4.8 更新订单详情和管理端查询，展示 provider、商品快照和履约状态

## 5. 管理后台与商品维护体验

- [x] 5.1 在 order-service admin-app 增加商品列表页，展示 code、名称、价格、状态、履约 key 和版本
- [x] 5.2 增加新建、编辑、上架、下架表单和明确的错误提示
- [x] 5.3 商品管理与订单管理使用同一应用，通过内部导航切换，不新增平台静态菜单事实源
- [x] 5.4 将 order-service 服务目录入口配置为多个模块权限的 OR 语义，确保商品管理员不因没有订单权限而失去应用入口
- [x] 5.5 使用真实管理员账号验证商品读写权限、只读角色和无权限角色的界面与接口行为

## 6. 自动化测试与反向验证

- [x] 6.1 商品目录单测：查询 active、重复 code、不可修改 code、价格和状态校验
- [x] 6.2 商品权限单测：商品 read/write 权限正确隔离
- [x] 6.3 价格安全测试：篡改客户端金额、名称或履约字段时，订单仍使用服务端目录值
- [x] 6.4 商品快照测试：商品改价/改名/下架后历史订单快照不变
- [x] 6.5 履约 registry 单测：正确分发、未知 key 拒绝、多个 handler 互不影响
- [x] 6.6 履约幂等测试：重复支付回调不会重复成功履约
- [x] 6.7 履约失败测试：失败记录、可重试、订单仍保持 paid
- [x] 6.8 支付流程测试：订单归属、provider 不可用、支付凭证和订单事件
- [x] 6.9 反向验证：移除 handler 注册、绕过服务端价格、去掉幂等锁时测试必须失败
- [x] 6.10 保留并通过现有 order-service、optimus-api、permission 和权限基线测试

## 7. 真实环境闭环验收

- [x] 7.1 执行商品表、订单快照和履约表 migration，核对 schema 与 entity 一致
- [x] 7.2 通过管理台创建一个演示商品并上架
- [x] 7.3 C 端读取商品列表并选择商品创建订单
- [x] 7.4 使用 Mock Provider 发起支付，确认返回统一支付凭证
- [x] 7.5 完成 Mock 支付，确认订单变为 paid、履约变为 succeeded
- [x] 7.6 重复支付回调，确认只增加 payment_duplicate 事件，不重复履约
- [x] 7.7 修改商品价格后创建新订单，确认旧订单金额/快照不变
- [x] 7.8 下架商品后确认新订单被拒绝，历史订单仍可查询
- [x] 7.9 通过管理台查询订单、商品、事件和履约状态，完成可追踪闭环
- [x] 7.10 清理测试数据前取得明确授权；保留必要的验证记录

## 8. 收尾与后续扩展边界

- [x] 8.1 更新 `TASKS.md`、`ROADMAP.md` 和产品说明，记录一方商品购买闭环完成范围
- [x] 8.2 清理失效的 optimus-ui 遗留商品页面或明确标记为不可用，避免两个商品事实源
- [x] 8.3 更新 order-service 接入文档，说明新增商品、履约 handler 和支付 provider 的方式
- [x] 8.4 明确二方/三方后续只通过订单事件、受控 adapter 和最小权限接入，不直接访问订单库
- [x] 8.5 归档本变更；真实微信/支付宝/聚合支付与营销活动另开变更

## 验证记录

- 单测：order-service 29/29，optimus-api 363/363；服务目录 OR 权限与菜单测试 13/13。
- 构建：order-service（含 admin-app）、optimus-api、optimus-ui、optimus-next 均成功；仅保留既有的 Vite/Next/Browserslist 警告。
- 无状态 smoke：`pnpm --filter @optimus/order-service verify:closed-loop` 全部通过。
- 真实开发环境：临时客户端账号完成商品读取、服务端定价、发起 Mock 支付、支付确认、demo 履约、重复回调幂等、改价快照、下架拒单和免费订单履约；真实管理员角色完成商品创建、编辑、上架、下架，商品只读角色读写隔离和无权限拒绝也已验证。
- 测试数据未清理，保留开发库中的验证用户、订单、事件和 inactive 测试商品，等待明确授权后再处理。
