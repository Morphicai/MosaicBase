# Design

## Context

`order-service` 随 Mosaic 部署并维护订单库。变更前 Mock 在进程内注册，模拟交易文件与订单服务使用同一个运行环境。平台已有独立应用发现、分端 MF 发布、私有 Node 授权和 Internal Gateway 服务身份。独立 Mock 复用这些机制，订单服务复用现有实收核对、退款和履约事务。 [提案](proposal.md) · [部署与四张时序图](../../../../docs/public-build/COMMERCE_PROVIDER_MF_DESIGN.md)

## Goals / Non-Goals

用一套本地 Compose 验证现有订单镜像动态接入独立供应商，完成一次性购买、订阅及原单退款。把 Mock 做成可复制的参考服务，公开业务契约保持独立。后续工作包括真实资金渠道、外部发布者的代码隔离及跨公网的供应商回调接入。首期用隔离数据从空库验收。

## Decisions

### 1. 部署单元和固定入口

| 组件 | 位置及实现 | 实施入口 |
| --- | --- | --- |
| 订单服务 | `packages/order-service` 独立镜像，沿用订单库卷和 Commerce Admin | `/api/commerce/*` 买家，`/admin/commerce/*` 商品运营，`/internal/commerce/*` 业务服务与受权供应商 |
| Mock 供应商 | `packages/commerce-provider-mock`，工作区服务包 `@mosaic-base/commerce-provider-mock`，有自己的 Dockerfile、SQLite 卷与测试 | Compose 根地址 `http://commerce-provider-mock:8200`，应用标识 `commerce-mock`，发布 `app.commerce-mock.payment` v1 |
| 供应商操作 | 订单服务 Node MF 通过宿主受控的 `MosaicServiceClient` 调用 | `/internal/commerce-provider-mock/v1/*`，目标服务 `commerce-mock`，仅登记为 Internal 目标 |
| 买家收银台 | 店铺在 Portal 同源页面加载供应商 Browser MF，验证后请求 Mock 收银台 | `/api/commerce-provider-mock/v1/checkout/*`，仅释放会话读取及确认所需操作 |
| 事件入口 | 供应商向 Commerce 发送已归一化的事件 | `POST /internal/commerce/v1/provider-events`，目标服务 `order-service` |
| 制品 | 同一个发行包含 Node 和 Browser，Core 导入已验证制品 | Node 通过 Core 私有快照及制品入口读取。Browser 通过 Portal 公开快照及 `/mf/*` 读取 |

工作区统一维护 Mock 的服务代码、双端制品、持久化和回归测试。服务包负责构建镜像和发布 MF，订单服务与店铺通过注册表消费运行时能力。开发、CI 和隔离验收可显式启用 Mock，正式环境拒绝启用模拟支付。供应商开发者可用同一套代码、README 和契约自检作为接入参考。

部署通过现有 Compose、Commerce 及独立 Mock 的叠加文件进行。运维在 Services 用 Compose 根地址发现 Mock，先批准入口与服务授权，再激活包含双端制品的发行。Mock 沿用 Notes 的应用清单和构建工具。Core 引导预置订单服务和 Mock 各自的派生身份，由容器以只读文件消费。应用注册与授权走平台管理入口。 [现有 Commerce 部署](../../../../docker-compose.commerce.yml) · [应用制品构建](../../../../examples/application-declarations/tooling.md) · [MF 注册](../../../../docs/MF_REGISTRY.md)

### 2. 契约、连接和运行时解析

`commerce-contract` 增加 Node 工厂能力形状、Browser 收银台接口、通用动作和归一化事件载荷。保留现有金额、订单、交易证据、退款和账期值对象。Node 基本操作为验证连接、按稳定付款 ID 发起或恢复、只读查询。目录与报价、关单、退款和订阅按能力声明。Mock 用这套契约实现所有当前参考场景。

Commerce Admin 从订单服务已授权的 Node 快照读取可用能力，选择供应商后创建停售状态的连接。首期采用独立应用登记，供应商服务 key 与 `appKey` 相同。核对能力命名空间与已批准的服务，保存应用、`connectionId`、供应商服务 key、能力 ID、主版本、商户、环境和批准的入口。能力与身份字段写入连接绑定及报价快照，创建付款时沿用原报价快照。连接启用时实际调用连接核验并检查任务需要的运行端。浏览器域名配置和商户凭据分别归属平台入口与供应商服务。更换商户、环境或不兼容契约时建立新连接。

订单服务进程通过 `getRegistrySnapshot`、Shell 和私有 Node loader 按能力 ID 和主版本解析动态连接。适配器来源随连接固化，进程内来源用于显式选择它的本地回归。动态能力解析失败时保留原单，返回不可用。进程重启时加载新快照，诊断记录注册表 revision、能力 ID 和实际发行。已有浏览器文档可以持有旧 Browser 制品，所以兼容发行继续接受仍有效的 v1 结账上下文。

### 3. 权限和买家结账

- **订单服务加载 MF**使用 `shell-config:read` 和按服务实例签发的私有 Node 凭据。启用 Core 的两项 MF 扩展开关，凭据通过订单服务只读挂载提供。重新签发时包含所有仍使用的 Node 能力。
- **内部操作和事件**使用 Gateway 签名上下文、目标服务 audience 和独立显式授权。拟用 `commerce:provider-control` 授给订单服务，供应商再校验调用方与当前商户范围。`commerce:provider-events` 授给参考供应商，Commerce 再校验发送服务、应用、连接、商户及环境。两项授权均走显式授权集合。Node 工厂从宿主取得限制在已批准 scope 的操作调用能力。
- **收银台**使用订单服务授予原买家的短期动作。Mock 签发不可猜测的会话票据并绑定应用、买家、原单、付款 ID、来源与有效期，验证时按已保存的购买条件处理。公开入口只能处理该会话，控制接口中的目录修改、自动场景、退款及续费控制均在受信运行配置或隔离测试组件中。店铺按通用动作加载 MF 或校验后跳转，返回与退出通过同一原单查询展示状态。

### 4. 资金事实、事件和恢复

先持久化 Commerce 付款尝试，再用同一付款 ID 调用供应商。Mock 以商户和稳定付款 ID 持久化交易，订单服务查询原尝试时沿用该 ID。实收证据核对原连接、应用、交易唯一归属、金额和币种，通过后与订单状态及唯一履约交接一起提交。同步自动结果和后台证据共用确认逻辑。报价过期或停售时停止签发新动作，已发出的会话由供应商按有效期或关单结果处理。关闭页面保留原尝试。若原交易仍可能收款，查询与恢复均沿用原尝试。

Mock 将交易、退款或账期变化和待送事件写入同一事务。投递携带稳定 `eventId`、连接与商户范围、事件类型及原外部对象引用。Commerce 按连接和事件 ID 接收并持久化，再应答接收成功。供应商超时或未获成功应答时以原事件 ID 重投。Commerce 后台复用现有通知重试机制，先关联原付款、退款或订阅，再经 Node MF 查询原对象。事件早于本地绑定或暂时查询失败时留待重试。授权运营从 Admin 原单发起补查，使用同一只读查询。

退款先复用 Commerce 原单的可退余额占用和稳定申请 ID，再由原供应商申请。确认批准时追加一条退款交接，业务可按独立游标续读。固定月付的首购确认后保存供应商订阅标识，Mock 在供应商侧推进测试账期，Commerce 通过事件或授权订阅同步查账期并为每期关联一张续费订单。业务服务分别按订单号和退款 ID 幂等消费。

## Risks / Trade-offs

| 风险 | 处理 |
| --- | --- |
| 激活发行后，有的宿主仍使用旧版本 | 按快照 revision 观察实载版本。首期由运维重启 Node，Browser 通过新文档刷新。兼容发行需能处理旧上下文和存量交易。 |
| 订单服务或 Mock 在写入后响应丢失 | 持久化稳定付款、退款及事件 ID。结果未知时查询原记录，确认未创建或已不可收款且无实收才开放替代。 |
| Gateway scope 已被其他服务占用 | 部署前核对 `commerce` 与 Mock scope 的归属。确认确系不用的旧声明后，通过平台审批的停用和移除流程释放。 |
| 供应商 MF 在消费者进程或买家页面有宿主权限 | 首期仅执行受信的参考 Mock。后续外部代码接入需独立确定其信任或隔离边界。 |
| 新版本有行为问题，而新售已暂停 | 按原连接查在途交易和退款。恢复已验证发行并刷新宿主，再基于原单证据解除停售。 |

## Migration Plan

1. 从隔离数据库和两个持久卷启动现有订单镜像与独立 Mock。先确认三类 Commerce 路由，再确认 Core 可发现 Mock 的双端发行和独立 scope。
2. 激活 `1.0.0`，对订单服务签发私有 Node 凭据，使用同一订单镜像重启。通过 Admin 建立两个 Mock 连接并绑定商品。通过店铺和原单交接按任务清单验收。
3. 以同一 v1 接口发布 `1.0.1`，暂停新增购买并在新旧宿主分别核对有效结账动作。刷新宿主，查询旧单、完成退款与账期同步，验证恢复新售和回滚。记录两个版本的制品、快照 revision 和业务证据。
