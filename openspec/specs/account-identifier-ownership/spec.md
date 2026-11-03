# account-identifier-ownership Specification

## Purpose

规定平台账号的邮箱、手机号和用户名如何在身份域内成为可验证、可撤销且唯一归属的登录别名，并允许各项目自行选择与配置登录入口；不对自然人建立唯一性判断。

## Requirements

### Requirement: 身份域内当前账号标识唯一归属

系统 SHALL 保持不可变的 `ClientUser.userId` 作为业务账号 ID。每个已正式绑定的 `email`、`phone` 或 `username` 标识 SHALL 在同一 Identity Domain、同一标识类型和规范化值范围内至多归属一个 `ClientUser`，且该唯一性 SHALL 跨 Connection 和 Realm 生效。一个用户 SHALL 能绑定多个不同的已验证邮箱，也 SHALL 能同时绑定多种标识或只绑定其中一部分；不同 Identity Domain 的相同值 SHALL 独立归属。系统不以自然人为数据库唯一键。

#### Scenario: 同一用户拥有邮箱和手机
- **WHEN** 用户 A 已验证并绑定邮箱 E 与手机号 P
- **THEN** 分别通过已开放的 E、P 登录路径认证后，平台返回相同的用户 A `userId`

#### Scenario: 同一账号拥有多个邮箱
- **WHEN** 用户 A 分别验证并绑定两个不同邮箱 E1、E2
- **THEN** E1 和 E2 均指向用户 A，且各邮箱仍不能同时正式归属另一个用户

#### Scenario: 不同邮箱保持独立账号
- **WHEN** 两条已验证外部身份分别使用不同邮箱，且没有匹配的准确外部身份、规范身份或显式账号绑定证明
- **THEN** 系统不因推测两条身份由同一人持有而自动映射至同一 `userId`，两个邮箱各自遵守 Domain 内唯一归属

#### Scenario: 跨 Connection 重复绑定
- **WHEN** 用户 B 经另一 Connection 尝试正式绑定用户 A 已占用的手机号 P
- **THEN** 系统拒绝绑定，不改动 P 的归属，也不合并 A、B

#### Scenario: 独立身份域
- **WHEN** 两个不共享 Identity Domain 的 Realm 分别绑定同一规范化手机号
- **THEN** 各 Domain 独立维护归属，不因此合并两个 `ClientUser`

### Requirement: 验证前不占用正式登录别名

邮箱和手机号 SHALL 在符合该标识的当前控制权证明后才能成为正式登录别名。待验证申请、上游资料中的联系字段和已解除绑定的历史记录 SHALL NOT 作为登录查找事实，也 SHALL NOT 抢占正式归属。用户名 SHALL 受平台命名空间与注册 Policy 约束。

#### Scenario: 未验证邮箱
- **WHEN** 新用户提交邮箱 E 但未完成要求的验证
- **THEN** E 不成为可登录别名，也不阻止已有合法持有人绑定 E

#### Scenario: 并发验证同一号码
- **WHEN** 两个账号并发完成同一手机号 P 的绑定证明
- **THEN** 至多一个账号取得正式归属，另一个收到不泄漏账号详情的冲突结果

### Requirement: 手机号换主与绑定生命周期

新绑或换绑手机号 SHALL 验证当前号码控制权；修改已有账号的绑定 SHALL 同时验证当前账号。手机号已经归属另一个账号时，另一位已认证用户取得的新短信证明 SHALL NOT 自动转移号码或合并业务数据；系统 SHALL 提供受审计的争议／恢复路径。解绑后旧号码 SHALL 不再用于查找旧账号，历史归属仍 SHALL 可审计。若 Realm 开放手机 OTP 单因素登录，系统 SHALL 明确按该安全策略处理已有账号登录；该模式不能声称能识别号码是否换主。

#### Scenario: 正常换号
- **WHEN** 已登录且重新认证的用户完成新号码验证，且新号码未被占用
- **THEN** 新号码成为其登录别名，旧号码退出当前登录查找，变更被审计

#### Scenario: 已认证的另一用户申请占用号码
- **WHEN** 已认证为用户 B 的申请者收到用户 A 已绑定号码 P 的短信验证码，并尝试绑定 P
- **THEN** 系统不将 P 的归属自动交给 B，并引导进入受保护的争议流程

#### Scenario: 号码换主后的单因素登录限制
- **WHEN** 新持有人仅持有用户 A 已绑定号码的有效 OTP，且 Realm 允许手机 OTP 单因素登录
- **THEN** 系统按单因素登录策略处理，且不得宣称能够仅凭 OTP 判断该人仍是用户 A；敏感操作按风险策略追加验证

### Requirement: 各项目独立开放手机号登录

管理员 SHALL 能按项目自行创建、命名和配置 Realm，并为每个 Realm 选择共享现有 Identity Domain 或使用独立 Domain；系统 SHALL 只使用实际配置的 Realm。Realm SHALL 独立配置是否开放手机登录及其展示顺序；手机号可以仅作联系资料、作为可选登录标识，或在项目确认短信投递和恢复能力后成为主要登录入口。未就绪的短信能力 SHALL NOT 出现在公开可用方式中。Identity Domain 的唯一归属和证明底线 SHALL 不因 Realm 展示选择而降低。

#### Scenario: 管理员创建自定义 Realm
- **WHEN** 管理员用自定 `realmKey` 创建 Realm，选择 Identity Domain 并绑定已就绪的登录路径
- **THEN** 该 Realm 的公开配置只返回其已发布路径，系统不因 Realm 名称或登录方式派生其它 Realm

#### Scenario: 自建 Realm 不要求手机
- **WHEN** Realm 未开启手机登录且用户只绑定邮箱或联合登录身份
- **THEN** 用户仍可注册、登录和找回账号，公开配置不要求手机号

#### Scenario: 手机优先项目
- **WHEN** Realm 开启并验收手机 OTP，设置它为首选登录路径
- **THEN** 公开配置按设定顺序展示手机入口，用户可只绑定手机号，但号码仍是可变的账号别名

#### Scenario: 仅作联系资料
- **WHEN** 项目把手机号配置为联系资料而非认证标识
- **THEN** 该资料不参与账号标识唯一归属或跨 Provider 用户匹配

#### Scenario: 两个自建 Realm 共享账号
- **WHEN** 手机优先 Realm 与邮箱优先 Realm 指向同一 Identity Domain
- **THEN** 两个 Realm 独立发布登录方式，并对正式邮箱／手机号共用同一归属唯一约束和 Domain 证明底线

#### Scenario: 两个自建 Realm 使用独立账号目录
- **WHEN** 两个 Realm 指向不同 Identity Domain
- **THEN** 相同邮箱／手机号可在两个 Domain 分别归属，系统不因同值自动关联跨 Domain 账号
