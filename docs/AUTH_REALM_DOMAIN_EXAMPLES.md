# 自建 Realm 与 Identity Domain 配置示例

Realm 是应用的登录入口和方式清单（持标量 `applicationKey` 归属应用，缺省 `client-app`）；Identity Domain 是账号标识的唯一归属范围。以下名称只是管理员自选的示例，不代表系统内置地区或用户分群。

> 旧版指针：2026-11-02 之前 Realm 以 `entryDomain` 定域；现演进为 `applicationKey` 引用应用数据行，示例语义不变。旧版本见 `identity-source-method-application` 变更合入前的 git 历史。

## 两个 Realm 共享账号目录

1. 管理员通过 `POST /auth/control/identity-domains` 创建 `{ "domainKey": "shared-users", "name": "共享用户目录" }`，记下返回的 `identityDomainId`。
2. 用相同的 `identityDomainId` 分别调用 `POST /auth/control/realms`，创建 `storefront` 与 `members`（`applicationKey` 缺省 `client-app`）。
3. 分别调用 `POST /auth/control/realms/:realmKey/connections` 把所需且已就绪的方式发布到该 Realm（创建发布记录），可设置 `displayOrder` 与默认项。管理员随后可用 `POST /auth/control/realms/:realmKey/connections/:connectionKey` 调整排序、许可或默认项；暂停新登录与结束已有会话使用明确的操作意图，不能把取消发布等同于撤销所有会话。

两个 Realm 的 `public-config` 只返回各自已发布、启用且就绪的登录方式；同一邮箱／手机号／用户名在 `shared-users` 内仍只有一个正式归属。会话可访问哪些业务资源由资源自己的 Realm／Domain 策略决定。

## 两个 Realm 使用独立账号目录

管理员再创建 `project-users` Domain，并将第三个 Realm `project` 指向它。即使 `project` 与 `storefront` 的用户验证了相同邮箱，也不会因为字符串相同而跨 Domain 关联 `userId`。各 Domain 有自己的唯一索引范围；业务数据隔离还需要资源授权与数据层分区。

创建 Domain 和 Realm 不会自动开放任何登录方式。管理员必须显式发布方式；`GET /auth/realms/:realmKey/public-config` 对不存在的 Realm 返回错误，对没有就绪发布的 Realm 返回空方式清单。邮箱／手机验证投递未就绪时，也不能把对应方式发布为可用登录。

## 管理端应用入口

归属 `admin-app` 的 Realm 与 C 端 Realm 结构相同，差别在应用行的能力引用（管理端完成策略出一次性票据而非 C 端会话）。方式不持应用标量：同一方式可被不同应用的 Realm 分别发布，统一链按事务 `applicationKey` ∈ 方式已发布应用集合判定归属，fail-closed。
