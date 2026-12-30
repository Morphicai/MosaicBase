# Commerce 供应商服务与 MF 接入

> 设计讨论稿。当前验收基线是订单服务进程内的 Mock 手动和自动支付。下文的独立供应商、动态加载与切换流程属于下一阶段设计。 [现有业务基线](COMMERCE_BUILT_IN_DESIGN.md) · [Mock 验收证据](../../openspec/changes/archive/2026-12-16-strengthen-commerce-provider-foundation/tasks.md#验收证据)

## 供应商交付什么

**供应商作为可独立部署的服务交付，通过 Mosaic MF 提供统一能力。** 供应商服务处理自己的支付、查询、退款和订阅，维护渠道凭据及运行数据。服务可以选择语言、数据库、内部模块和部署拓扑。Commerce 依赖能力标识、契约主版本和规范化结果。

供应商可以用同一个进程提供 API、收银台及 MF 制品，也可以分开部署。对 Mosaic 而言，Browser 和 Node 是同一项能力的消费目标。存在买家交互时可发布 Browser 目标，自动支付或纯服务端操作只需要服务端能力。 [Mosaic 应用与能力模型](../APPLICATION_CAPABILITY_MODEL.md)

| 位置 | 模块 | 职责与数据归属 |
| --- | --- | --- |
| Commerce | 商品与渠道 | 管理商品、上下架、履约配置和多渠道绑定。每条绑定选择 Mosaic 定价或供应商定价。根据所选渠道生成买家报价，保存有效期和绑定版本。 |
| Commerce | 订单 | 按买家和购买请求幂等建单，保存商品、报价、履约和原渠道快照，并提供按应用授权的原单查询。 |
| Commerce | 支付与对账 | 持久化付款尝试，按原连接调用 Node MF，接收可验证的供应商通知并补查。核对交易归属、实收金额和币种，提交付款结果和订单状态。 |
| Commerce | 退款与订阅 | 按原交易控制退款额度、提交申请并核对退款。保存供应商订阅关系与账期，经原连接核对每期交易。 |
| Commerce | 履约交接 | 和付款确认一并登记唯一交接记录，授权业务后端按游标续读。退款获批后登记独立的退款变化。 |
| 供应商 | Node MF | 向订单服务提供统一的付款、查询及可选能力，例如目录报价、关单、退款和订阅。首轮由 Node MF 调用独立供应商服务。 |
| 供应商 | Browser MF | 在买家页面按需加载，使用短期结账上下文打开弹窗、嵌入收银台或跳转，将页面控制交还购买客户端。 |
| 供应商 | 服务与存储 | 持有商户凭据、外部交易、退款和订阅关系。执行渠道操作、验签渠道 Webhook 并归一化差异，提供可核对的事件引用和资金事实。 |
| Mosaic 平台 | Core、Gateway 与 Shell | Core 管理应用登记、MF 发行和消费授权。Gateway 负责已批准入口的路由，Shell 从宿主加载的注册表快照解析对应运行端的能力。 |
| 消费方 | 购买客户端与业务后端 | 购买客户端负责展示商品、确认报价、发起结账和查询原单。业务后端按交接记录核单及幂等履约，在自己的系统管理发放、用量和退款后的处理。 |

这些是逻辑模块。Commerce 模块部署在订单服务中，Node 和 Browser MF 是供应商面向两个运行端的契约入口。`@mosaic-base/commerce-contract` 可作为独立包供双方开发和校验契约，新增兼容供应商通过注册表提供实现。 [现有 Commerce 契约](../../openspec/specs/commerce-contract/spec.md)

当前订单服务在启动时注册进程内适配器，店铺也直接识别 Mock 收银台。首轮实现增加按连接动态解析的 Node 调用入口、通用结账动作和统一供应商事件入口。现有进程内 Mock 验收用来回归同一套订单、退款与履约规则。 [现有适配器装配](../../packages/order-service/src/business/commerce/commerce.module.ts) · [现有店铺](../../packages/order-service/public/storefront/storefront.js)

## 部署与 Gateway 路由

| 场景 | 服务与存储 | 对外入口 |
| --- | --- | --- |
| 内置 Commerce | `order-service` 随 Mosaic 交付，可独立构建镜像。运维使用 Compose 或等效配置部署，订单服务运行自身迁移并持久化订单库。 | Commerce 持有 `commerce` scope。买家走 `/api/commerce/*`，运营走 `/admin/commerce/*`，业务核单与交付走 `/internal/commerce/*`。 |
| 进程内 Mock | 现有本地及 CI 验收方式，和订单服务一起启动。 | 经现有 Commerce 入口验收。 |
| 独立 Mock + MF | 首轮与 Commerce 使用同一套本地 Compose，分开运行、分卷存储。Core 通过 Compose 服务地址发现 Mock 的应用声明和 MF 发行。 | Portal 提供 Browser 制品。Mock 收银台若需调用自身后端，批准单独的公开 scope，例如 `/api/commerce-provider-mock/*`，仅承载结账操作。本地环境即可完成验收。 |
| 外部供应商服务 | 供应商独立部署。Core 访问供应商用于登记的根 origin，并从同源声明拉取 MF 发行。 | 需要公开的收银台与上游 Webhook 可走供应商自己的 HTTPS 地址，也可声明独立的 Gateway scope。服务端控制接口使用受保护的入口。部署在同一公网域名下时，各服务按已批准的 scope 分流。 |

现有 Commerce 的 Public、Admin 和 Internal 目标均指向 `order-service`，转发基路径分别为 `/public`、`/admin` 和空路径。部署与登记是两个步骤，可以由运维直接交付镜像，再在 Services 配置并批准路由。登记发现地址使用 Core 可达的独立根 origin，例如本地 `http://commerce-provider-mock:8200`。`/api/commerce-provider-mock/*` 是可选的公网转发入口。接入前核对现有 `commerce` scope 的归属，旧声明仍占用时按 Services 的停用和移除流程释放。 [订单服务路由配置](../../packages/order-service/README.md#run-commerce-with-mosaic) · [应用发现与路由](../APPLICATIONS.md#application-relationships-and-mf) · [应用声明移除](../APPLICATIONS.md#service-catalog-writes-and-operations-reads)

Core 分别提供 Node 私有快照和制品，Portal 提供公开 Browser 快照及 `/mf/*` 制品。独立业务站点若要使用 Browser MF，在受控的 Portal 入口取得公开快照和制品，例如在业务站点同源转发 `/api/public/mf/registry` 和 `/mf/*`。客户端按订单服务返回的能力和动作打开收银台。也可使用通用跳转动作，在供应商自己的页面完成交互。 [MF 注册和加载](../MF_REGISTRY.md)

## 最小契约

付款发起和只读查询是服务端基本能力。发起收到 Commerce 的原连接、订单、稳定付款 ID 和已同意的购买条件，返回原交易引用、状态、已取得的证据及可选结账上下文。结果未知时继续查询原尝试，确认原交易未创建，或已无法收款且无实收，才允许替代付款。

其他能力按供应商实际支持情况声明。目录定价提供商品和价格列表、详情及最终报价，Mosaic 定价按订单确认金额处理。退款提供原交易申请和查询，订阅提供外部订阅、账期、交易与取消安排，供应商负责自动续费。关单结果区分已关闭、仍可收款和暂时未知。

Commerce 将结账结果归一为三种情况。需要交互时返回 Browser MF 动作或受信的 HTTPS 跳转，自动或待确认付款可只返回订单状态。可执行动作必须绑定应用、买家、订单、付款尝试、受信来源和有效期。原单查询读取 Commerce 已确认的状态，恢复收银台由受保护的付款接口重新检查原尝试和当前可售条件。

上游渠道 Webhook 由供应商服务验签和归一化。供应商把稳定事件 ID 和原交易引用送到统一 Commerce 事件入口。首期独立 Mock 使用 Internal Gateway 和供应商服务身份，候选路径为 `/internal/commerce/v1/provider-events`。Commerce 校验该身份在目标连接上的写入权限。外部部署如需通过公网送达，另行启用 `commerce` scope 下的专用事件入口和连接绑定的签名认证，共用事件校验及持久化逻辑。Commerce 幂等持久化后返回接收成功，后台再经原连接查询。若通知先于交易绑定到达，保留待查记录并重试。 [通知与核单规范](../../openspec/specs/commerce-provider-integration/spec.md)

```mermaid
flowchart LR
    Core["Core 服务目录与 MF 注册表"]
    Portal["Portal 与 Browser MF 制品"]
    Gateway["Mosaic Gateway"]
    Admin["Commerce Admin"]
    Buyer["商品页 / 统一购买客户端"]
    Order["Commerce 订单服务"]
    BrowserMF["供应商 Browser MF"]
    NodeMF["供应商 Node MF"]
    Provider["供应商服务及其存储"]
    Business["业务服务"]

    Buyer -->|"Public 购买"| Gateway
    Admin -->|"Admin 配置与核单"| Gateway
    Business -->|"Internal 核单与交付"| Gateway
    Gateway -->|"commerce scope"| Order
    Buyer -->|"按单据返回的能力打开结账"| BrowserMF
    Order -->|"按原连接调用支付契约"| NodeMF
    Core -->|"Browser 注册表投影"| Portal
    Portal -->|"公开 Browser 制品"| BrowserMF
    Core -->|"获授权的 Node 制品"| NodeMF
    BrowserMF -->|"使用短期结账上下文"| Provider
    NodeMF -->|"经授权执行供应商操作"| Provider
    Provider -->|"受权通知原交易变化"| Gateway
```

## 从看到商品到付款入账

以一次性商品为例。图中 `Commerce` 汇总商品与渠道、订单、支付和履约交接模块，请求经过各自获授权的 Gateway 入口。买家交互和服务端核对可以独立推进。

```mermaid
sequenceDiagram
    participant Web as 商品页与统一购买客户端
    participant C as Commerce
    participant N as 供应商 Node MF
    participant B as 供应商收银台
    participant P as 供应商服务
    participant Biz as 业务后端

    Web->>C: 读取应用已上架且有可售渠道的商品
    C-->>Web: 商品、可选渠道与参考价
    Web->>C: 选渠道并请求买家报价
    alt 供应商定价
        C->>N: 按连接和外部价格引用请求报价
        N->>P: 查询当前结算条件
        P-->>N: 金额、币种和适用明细
        N-->>C: 归一化报价
    else Mosaic 定价
        C->>C: 按所选渠道的配置计算应付金额
    end
    C-->>Web: 报价 ID、应付金额、币种和有效期
    Web->>C: 买家确认报价，提交报价 ID 和购买请求 ID
    C->>C: 校验买家与报价，幂等建单并保存快照
    C-->>Web: 待付款的 Mosaic 订单号
    Web->>C: 为原单发起付款
    C->>C: 持久化或复用付款尝试，确定原连接与契约版本
    C->>N: 解析 Node 能力，按稳定付款 ID 发起或恢复
    N->>P: 以原连接创建或取得外部交易
    P-->>N: 交易引用及资金事实或结账上下文
    N-->>C: 归一化结果
    opt 发起结果自带可核实的资金证据
        C->>C: 核对原交易并原子提交确认结果
    end
    C-->>Web: 原单状态和可选结账动作
    par 买家结账与查单
        opt 需要买家确认
            Web->>B: 加载 Browser MF 或执行已批准的跳转
            B->>P: 买家确认后由供应商处理付款
            B-->>Web: 返回原单页面
        end
        opt 买家回页或稍后重开订单
            Web->>C: 查询同一个订单号
            C-->>Web: 当前订单状态，可能仍待确认
        end
    and 服务端接收通知与核对
        opt 已有签名通知
            P->>C: 通知原交易变化
            C->>C: 认证来源，校验连接并去重持久化
            C-->>P: 应答已接收
        end
        opt 后台处理待查事件或收到授权补查请求
            C->>N: 按原连接查询原交易
            N->>P: 只读查询原交易及实收事实
            P-->>N: 返回可查证的原交易结果
            N-->>C: 归一化原交易证据
            alt 核实实收且符合原单条件
                C->>C: 同事务确认付款、已支付订单和唯一履约交接
            else 待确认、确定失败或证据冲突
                C->>C: 记录核对结果和原付款尝试
            end
        end
    end
    opt 订单已确认付款并登记履约交接
        Biz->>C: 授权核单并按游标读取交接
        C-->>Biz: 已支付原单及履约快照
        Biz->>Biz: 按订单号幂等交付
    end
```

付款发起返回的服务端实收证据、签名通知后的原交易查询和授权补查，都进入同一套核对逻辑。证据须能关联原连接、环境、商户、付款 ID 和交易引用，并匹配报价快照的应付金额与币种。收银台返回用于刷新原单，浏览器已关闭时，通知和补查仍可独立完成入账。付款结果未知时继续查原尝试，只有确认原交易未创建，或已无法收款且无实收，才允许替代付款。 [付款生命周期](../../openspec/specs/order-purchase-lifecycle/spec.md) · [履约交接](../../openspec/specs/order-fulfillment/spec.md)

订阅首购复用这条链路，核实首期后绑定原订阅。后续由供应商按账期扣款，Commerce 通过通知和原连接查询核实当期交易，为该账期关联一张续费订单。 [订阅规范](../../openspec/specs/commerce-subscriptions/spec.md)

```text
startPayment(order, buyer):
    attempt = reserveOwnedAttempt(order, buyer)
    connection = requireOriginalConnection(attempt)
    provider = resolveApprovedNodeCapability(connection.capabilityId, connection.contractMajor)
    result = invokeOrRecover(provider, attempt)
    reconcileOriginalTransactionWhenVerifiable(attempt, result)
    return orderStateWithOptionalCheckoutAction(order, connection, result)

openCheckout(approvedAction):
    handleCheckoutAction(approvedAction, onReturn = refreshSameOrder)

receiveProviderChange(request):
    change = authenticateAndValidateConnection(request)
    persistDeduplicatedEvent(change)
    return accepted

processProviderChange(change):
    (attempt, connection) = findOriginalAttemptOrRetryLater(change)
    provider = resolveApprovedNodeCapability(connection.capabilityId, connection.contractMajor)
    evidence = provider.queryOriginalTransaction(attempt)
    reconcileOriginalTransactionWhenVerifiable(attempt, evidence)
```

自动付款的发起结果和后台补查调用同一个核对入口。处理待查事件时，找不到原绑定或查证暂时失败则保留待查，查证完毕后才标记处理完成。授权补查走同一个原交易查询。 [付款核对与可靠通知](../../openspec/specs/commerce-provider-integration/spec.md)

## 三个角色的业务闭环

### 运维视角 · 供应商从部署到可用

```mermaid
sequenceDiagram
    actor Ops as 平台运维
    participant S as 供应商服务
    participant Core as Admin 与 Core
    participant C as Commerce 与 Node 宿主
    participant Portal as Portal
    participant Web as 买家宿主

    Ops->>C: 随 Mosaic 部署订单镜像与持久卷
    Ops->>Core: 登记订单服务，配置 commerce 的三类 Gateway 入口
    Ops->>S: 独立部署供应商服务及存储，配置商户与环境
    Ops->>Core: 在 Services 提交 Core 可达的供应商根 origin
    Core->>S: 读取应用声明，预览入口和 MF 元数据
    Ops->>Core: 批准集成、Gateway 入口与服务授权
    Core->>S: 验证批准来源的 MF 制品
    Ops->>Core: 选择并激活已验证发行
    Ops->>Core: 授权订单服务读取私有 Node 快照及能力
    Ops->>C: 交付 Node 凭据并刷新订单服务宿主
    C->>Core: 读取获授权的 Node 快照，验证实际加载版本
    Ops->>C: 创建暂未开售的连接，绑定能力、主版本、商户与环境
    alt 使用 Browser MF
        Web->>Portal: 新文档取得 Browser 快照和制品
        Web->>Web: 验证对应运行目标可加载
    else 使用托管收银台
        Web->>S: 验证已批准的跳转入口可达
    else 无买家交互
        Note over C,Web: 验证服务端付款和查证
    end
    C->>S: 经 Node MF 核验连接与所需业务能力
    C-->>Ops: 返回连接核验结果
    Ops->>C: 确认就绪后开启连接的新售
    opt 切换兼容发行
        Ops->>C: 暂停该连接的新售，保留原单操作
        Ops->>Core: 激活候选发行并保留可回滚版本
        Ops->>C: 刷新 Node 宿主，买家宿主用新文档验证
        C->>S: 通过原连接查付款、订阅与退款
        alt 新旧消费者和存量交易都通过核对
            Ops->>C: 恢复新售
        else 核对失败
            Ops->>Core: 回滚到已验证发行
            Ops->>C: 刷新宿主并继续核对原单
        end
    end
```

私有 Node 消费依赖订单服务的 `shell-config:read` 授权和 MF 消费凭据。Core 部署需启用 `MOSAIC_MF_EXTENSIONS` 与 `MOSAIC_MF_NODE_EXTENSIONS`。当前凭据按服务实例和能力集合签发，重新签发会替换旧凭据，扩展供应商时要保留仍使用的能力授权。兼容供应商的接入目标是免重建。首轮按重启 Node 宿主和重新打开 Browser 文档刷新快照，记录宿主实际生效的注册表版本。已打开的收银台可能继续使用旧版本，新旧制品在过渡期都需要能处理已签发的有效结账上下文。 [Node 消费授权](../MF_REGISTRY.md#discover-and-enable-a-business-extension) · [凭据签发](../../packages/core/src/system/federation/capability-identity.service.ts)

运维闭环以宿主能加载能力、目标商户与环境可用、历史交易可继续处理为完成条件。Commerce 停售只关闭新报价和新结账动作，继续接收通知、查原交易、处理退款和同步续费。已发出的结账会话若要停止收款，由供应商执行关单并返回可核实结果。停用应用集成、停用 MF 发行和停容器各有运行影响，执行前须确认在途与可退款订单已保留可用路径。兼容发行沿用能力 ID 和契约主版本，并读写原连接交易。破坏性变更以新能力 ID 及可并行发布的发行单元交付，保留旧能力和服务路径直到旧单无需继续操作。商户或环境变更用新连接。 [应用与能力](../APPLICATION_CAPABILITY_MODEL.md) · [应用集成停用](../APPLICATIONS.md#service-catalog-writes-and-operations-reads)

### 运营视角 · 配完商品并验证能买

```mermaid
sequenceDiagram
    actor Operator as 商品运营
    participant Admin as Commerce Admin
    participant C as Commerce 商品与渠道
    participant P as 供应商能力
    participant Shop as 店铺

    Operator->>Admin: 创建草稿商品，选择购买类型和履约配置
    Admin->>C: 保存商品，读取本应用可用连接
    loop 配置一条或多条渠道
        Operator->>Admin: 选择连接及定价方式
        alt 由供应商定价
            Admin->>C: 查询目录并提交选中的供应商商品与价格
            C->>P: 经 Node MF 查询目录及核对价格详情
            P-->>C: 返回商品归属、币种、周期和可售状态
        else 由 Mosaic 定价
            Operator->>Admin: 填写金额和币种
            Admin->>C: 保存本地金额，校验连接接受该定价
        end
        C-->>Admin: 保存渠道绑定和版本，或返回校验问题
    end
    Operator->>Admin: 上架商品
    Admin->>C: 校验履约配置及可售渠道
    Operator->>Shop: 用正常购买入口查看商品并选择渠道
    Shop->>C: 读取上架商品和已配置可选渠道
    C-->>Shop: 商品、渠道及可用参考价
    Shop->>C: 请求所选渠道的最新报价
    opt 供应商定价
        C->>P: 重新核对绑定和当前结算条件
        P-->>C: 返回当前价格及可售状态
    end
    alt 可取得有效报价
        C-->>Shop: 返回本次应付金额，改价时由买家重新确认
    else 绑定或价格失效，或当前查询不可用
        C-->>Shop: 提示所选渠道暂不可报价，保留其他渠道
    end
```

运营为每条渠道维护一种定价来源。供应商定价只保存外部商品和价格引用，目录页面展示候选渠道和参考价，运行时报价确认实际可买的渠道及金额。外部价格失效时，所选渠道暂停出具报价。外部仍可售但已改价时，新报价值由买家重新确认。已创建的订单保留自己的快照。原报价仍有效且购买条件相同时，买家可在原单重试。换价或换渠道时，买家需确认新报价。若已为原单尝试付款，须先核实原交易未创建，或已无法收款且无实收，再按新报价建单。商品配置与退款、核单分别按应用和操作授权。 [商品目录](../../openspec/specs/order-product-catalog/spec.md) · [供应商能力](../../openspec/specs/commerce-provider-integration/spec.md)

### 用户视角 · 买到商品并看到结果

```mermaid
sequenceDiagram
    actor Buyer as 买家
    participant Shop as 商品页与收银台
    participant C as Commerce
    participant App as 业务应用

    Buyer->>Shop: 打开商品页，查看商品和可用渠道
    Buyer->>Shop: 选渠道，确认最新应付金额
    Shop->>C: 按确认报价建单并发起付款
    C-->>Shop: Mosaic 订单号、当前状态及可选结账动作
    opt 需要确认付款
        Shop-->>Buyer: 打开对应收银台并展示金额
        alt 买家确认付款
            Buyer->>Shop: 确认付款并回到原订单
        else 买家关闭收银台
            Buyer->>Shop: 离开收银台
            Note over Shop,C: 原尝试继续等待付款结果
        else 买家请求取消付款
            Buyer->>Shop: 取消该笔付款
            Shop->>C: 请求关闭原尝试
            C-->>Shop: 返回核实后的结果或待确认
        end
    end
    Buyer->>Shop: 查看结果，也可稍后回订单页
    Shop->>C: 查询同一订单号
    alt 已核实付款
        C-->>Shop: 显示已付款
        App->>C: 按原单读取履约交接
        App-->>Buyer: 交付商品或在业务页面显示权益
    else 付款结果仍待确认
        C-->>Shop: 显示待确认，可请求恢复仍有效的原收银台
    else 原交易未创建，或已无法收款且无实收
        C-->>Shop: 显示未付款及原因，按有效购买条件重试
    end
```

用户闭环以同一订单号查到付款、并在业务应用取得商品或权益为完成条件。业务交付延迟时，已核实的付款状态保持可查。支持关单的连接可受理买家的取消请求，在供应商确认原交易不可收款且无实收前，订单保留原尝试，后续收到实收证据仍可核单。发生售后时，有权限的运营从原单申请退款，Commerce 按原连接核对退款，买家在原单查看进展，业务服务按退款 ID 幂等处理权益变化。自动 Mock 走图中的同一套建单和核对流程，跳过人工确认。 [原单退款](../../openspec/specs/order-refunds/spec.md) · [Mock 验收证据](../../openspec/changes/archive/2026-12-16-strengthen-commerce-provider-foundation/tasks.md#验收证据)

## 信任与运行边界

MF 制品在消费端执行。Admin 的应用集成审批、MF 激活、私有 Node 消费授权和 Commerce 业务授权分别生效。首轮使用受信的自有 Mock 服务和受审的 Node 调用入口，授权范围限定到订单服务实例及所需能力。公开 Browser 制品由平台加载，结账访问由绑定原单的短期上下文和供应商业务授权保护。通用跳转验证目标来源，回页结果只触发原单查询。

Node MF 与订单服务共享进程权限，Browser MF 与买家页面共享宿主执行环境。接入超出宿主信任范围的供应商前，服务端需落实受信调用入口或隔离执行宿主，买家侧可使用供应商自有结账页面。商户凭据由供应商服务持有，Node MF 私有制品凭据由订单服务的受保护运行环境持有，客户端仅取得结账所需的上下文。 [分端加载与授权](../../openspec/specs/federated-capability-loading/spec.md)

## 按阶段验证

1. **在本地 Compose 部署独立 Mock。** 保留 Commerce 三类路由，为 Mock 分配独立服务地址及持久卷。Mock 实现手动和自动付款、交易查询、模拟事件和退款，发布 Node 和 Browser 目标。通过 Services 登记并激活发行，核对 Node 授权、Browser 制品和结账入口，验证跨应用、跨连接和未经授权的请求会被拒绝。
2. **用正常业务入口验收。** 通过 Commerce Admin 配置供应商连接、渠道和商品。从店铺验证改价与渠道不可用、手动付款与自动付款。买家关页后，经统一事件入口和原交易补查完成同一笔入账。通过 Internal 核单并读取唯一履约交接，再从 Admin 发起原单退款。验收通知重复或提前到达、源服务超时后恢复，以及关闭收银台和取消付款的不同结果。
3. **验证发行切换、停购和恢复。** 使用另一个兼容 Mock 发行，记录 Node 重启与 Browser 新文档的生效版本。先停售并查询存量付款、订阅和退款，再验证新单结账及回滚后的旧单查证。完成后再制定 Paddle 的契约映射和沙箱验收。 [Paddle 一次性归档](../../openspec/changes/archive/2026-12-29-add-commerce-paddle-checkout/tasks.md) · [Paddle 月付归档](../../openspec/changes/archive/2026-12-30-add-commerce-paddle-subscriptions/tasks.md)
