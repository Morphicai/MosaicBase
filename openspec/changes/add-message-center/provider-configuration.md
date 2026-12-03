# 消息供应商配置

## 业务消息直发

1. 打开「消息中心 → 供应商」，新增或复用支持正文直发的业务通知连接。填好凭据、检查并启用。邮件可选 Resend，短信可选 Twilio。
2. 打开「消息中心 → 发送」，为当前环境的邮件或短信设置默认连接。每个渠道使用一条连接。阿里云审核短信继续通过已配置签名和模板的场景发送。
3. 使用表单填写收件人、正文和邮件主题，或在「SDK 代码」中编辑并运行一条 `mosaic.sendEmail` 或 `mosaic.sendSms` 调用。提交后打开「发送记录」，查看供应商受理状态和流水号。Twilio 记录可以主动查询供应商状态，Resend 送达状态由签名回执更新。

### Twilio 短信

- 从 Twilio Console 取得 Account SID。发件标识可使用 Twilio 号码（E.164）或 Messaging Service SID。为 Mosaic 连接创建 API Key，将 API Key SID 和 API Key Secret 填入「凭据」弹窗。连接检查确认配置格式，真实试发确认账号与发件标识可用。[API Keys](https://www.twilio.com/docs/iam/api-keys) · [Message Resource](https://www.twilio.com/docs/messaging/api/message-resource)
- 试发使用该账号和发件标识支持的测试号码。后台收到 Message SID 后显示受理，状态查询取得 `delivered` 时显示送达。Twilio 沙箱类凭据产生的模拟结果单独记录。[Test credentials](https://www.twilio.com/docs/iam/test-credentials)

## 后台入口与配置关系

第一阶段后台提供「供应商」「发送」「发送记录」。供应商页维护连接和凭据，发送页负责选择直发连接与试发。已有内置邀请、阿里云审核模板和 Supabase Hook 继续按 Core 配置运行，旧的配置页面地址会回到供应商页。

- 「供应商」维护投递连接。驱动定义供应商能提供的渠道和配置项，连接保存一组发件设置、环境和凭据。同一连接可被多个场景使用。
- 模板与布局维护已绑定的消息内容。Mosaic 渲染 Resend 和 SMTP 邮件的多语言主题与正文。阿里云在供应商侧渲染审核短信，Mosaic 的短信文案用于参考预览。
- 场景定义渠道、用途和变量，关联一个供应商连接及一个已发布模板版本。使用阿里云时，场景还按语言关联审核模板编号、签名与变量映射。
- 「发送记录」展示某次发送实际使用的连接、语言和版本。切换场景配置后，业务依然使用该场景键，历史记录仍关联原投递配置。

## Resend

1. 在 Resend 验证发件域名并创建限制为发送邮件的 API Key。需要隔离测试和正式投递时，为两个连接分配各自的 Key 和发件地址。 [域名文档](https://resend.com/docs/dashboard/domains/introduction) · [API Key 管理](https://resend.com/docs/dashboard/api-keys/introduction)
2. 通过 `POST /api/system/messaging/connections` 创建连接，提交 `name`、`driverKey: "resend"`、`settings.fromAddress` 和可选的 `environment`。省略环境使用 `default`。自定义环境先在密钥管理中创建。新连接处于停用状态。
3. 在连接详情打开「配置凭据」。可以直接输入 API Key，也可以在同一个选择器里搜索并选用「密钥管理」中当前环境已填值的共享密钥。选用已有密钥和输入新值都需要 `platform:secrets:bind` 与 `platform:messaging:credential`；管理接口只返回密钥名称和 ID 等元数据。输入的新值必须选择分组并命名，成为该连接专用的命名密钥；建议名为 `messaging/<驱动>_<字段>`，可修改。
4. 调用 `POST /api/system/messaging/connections/:id/check`，提交当前 `revision`。Resend 的 `configuration-valid` 表示发件地址格式、凭据结构和连接环境在 Core 通过校验。候选试发获得供应商流水号，才证明该组合已获受理。
5. 调用 `PATCH /api/system/messaging/connections/:id`，以最新 `revision` 与 `enabled: true` 启用连接。每次操作使用返回的新修订。修改发件地址会生成新的设置修订，已生效场景按它绑定的修订运行，直到切换场景。停用后依赖该连接的场景无法开始新的投递。

连接启用与场景启用是两次操作。场景生效前还要选择该连接、完成受限试发并确认绑定。邮件受理和最终送达分别显示。

凭据通过通用绑定保存：连接的每个密钥字段在当前环境以 `分组/键名` 指向一条密钥，回执签名密钥是字段 `signingSecret`。绑定随连接环境生效，Core 在发送和验签时读取该环境的生效值；绑定关系和使用方可在「密钥管理」中反查，被引用的密钥不能删除。详见[密钥管理](../../../docs/SECRETS.md)。

## 已有场景与 Core 管理接口

- 持有对应权限的管理员可通过 Core 的 `/api/system/messaging/templates` 和 `/api/system/messaging/layouts` 创建及发布修订。正文和布局使用纯文本，邮件渲染时转义。模板变量使用 `{{variableName}}`，合法变量由场景定义。
- Core 的 `POST /api/system/messaging/scenes/:key/test` 接受候选连接、已发布模板和测试收件人。试发获受理后，用返回的消息 ID 调用同一场景的 `activate` 路径。试发记录关联该候选的连接、凭据、设置、模板和布局修订。连接选择和投递使用 Core 的 `MOSAIC_MESSAGING_ENVIRONMENT`，缺省为 `default`。
- 内容编辑角色可保存和预览草稿。管理员独立分配发布、试发、连接、凭据、应用访问和发送记录权限。发布到现有场景可以更新文案和布局，同时保留原连接与设置修订。
- 认证邮件使用专用正文位置和样例值预览。Resend 的跟踪设置作用于发件域；在 Resend 域名配置中关闭打开和点击跟踪，再在对应连接中确认。受限发送 Key 仅负责发信，域配置需要在供应商侧核对。 [Resend 跟踪配置](https://resend.com/docs/dashboard/domains/tracking)

## Resend 回执与诊断

1. 将公开 HTTPS 入口转发到 Core。Core 根据 `MOSAIC_MESSAGING_PUBLIC_URL`、`MOSAIC_PORTAL_PUBLIC_URL` 或 `SITE_PUBLIC_URL` 生成回执地址，按此顺序取值。
2. 在 Resend 添加该连接的回执地址，订阅 `email.sent`、`email.delivered`、`email.bounced`、`email.failed`。把该端点的签名密钥写入连接的「供应商回执」。反向代理原样传递请求体及 `svix-id`、`svix-timestamp`、`svix-signature`。 [Resend 验签文档](https://resend.com/docs/webhooks/verify-webhooks-requests)
3. 发送记录中的「供应商已受理」来自发送响应；「已送达」来自可信回执。验证依据是原连接及供应商流水号，切换连接后原端点仍可更新旧记录。
4. 原始回执正文不存储。未匹配回执保留脱敏字段，可在 24 小时内和随后确认的受理记录关联。每条连接最多保留 1,000 条未匹配记录，新的回执会清理该连接过期的未匹配记录。未知结果保留原消息，运维可用供应商流水号检查已关联的记录。

## 管理员邀请

发布、试发并启用「管理员邀请」和「邀请邮箱验证」两个场景后，超级管理员可通过 Core 的 `/api/auth/control/invitation-delivery` 切换投递模式。开通、重发和接受步骤的验证码都使用这一投递模式。受邀人所选语言随邀请保存，随后按各场景的发布语言与默认语言解析。切换前使用部署 SMTP。回退通过同一接口执行，并要求旧 SMTP 已配置。

验收时使用受控邀请邮箱和真实已验证的 Resend 发件域。核对中文与英文的邀请、验证码、账号激活、独立应用通知和真实送达回执。

## 阿里云短信

1. 在阿里云准备已审核的短信签名、模板及模板变量名。为连接配置有 `dysms:SendSms` 与 `dysms:QuerySendDetails` 权限的专用凭据。一条连接可服务多个场景。认证场景选择「认证」用途。
2. 在短信场景选择已发布的本地模板与供应商连接。为模板的每种语言填写审核模板编号、短信签名和供应商变量名。例如将阿里云的 `code` 绑定到 Mosaic 的 `verificationCode`。后台预览展示参考文案，实际正文由阿里云审核模板决定。
3. 用已获许可且符合模板要求的测试号码试发，收到供应商受理后启用场景。发送与查询使用国际号码格式；适用的中国大陆手机号会按阿里云接口格式处理。
4. 在发送记录详情查询供应商状态。查询使用原连接、`BizId`、提交日期和加密号码，核对返回的号码及业务 ID 后更新。后台保留脱敏号码，查询数据保存 7 天并由 Core 定时清理。供应商受理和最终送达分别记录。 [发送接口](https://help.aliyun.com/zh/sms/developer-reference/api-dysmsapi-2017-05-25-sendsms) · [状态查询接口](https://help.aliyun.com/zh/sms/developer-reference/api-dysmsapi-2017-05-25-querysenddetails)

## Supabase Send SMS

1. 启用已通过试发的认证短信场景。可使用安装时预置的 `supabase-sms-verification`，或为项目建立专属的认证短信场景。
2. 通过 Core 的 `/api/system/messaging/hooks` 创建 Hook，指定项目及场景。将生成的 HTTPS 地址填入受控 Supabase 项目的 **Authentication → Hooks → Send SMS**。为该项目生成独立的签名密钥，将 `v1,whsec_…` 写入 Mosaic 对应 Hook。轮换时同步更新两端。HTTPS 转发应保留原始请求字节及 `webhook-id`、`webhook-timestamp` 和 `webhook-signature`。
3. 启用 Mosaic Hook 后，在受控项目发起一次登录，核对供应商受理、收件人实际收到验证码、Supabase 验证通过，以及可查询的发送状态。Mosaic 在入口内预留 4.5 秒响应预算；只有持久化供应商受理后才返回 `200 {}`。重复事件复用原受理结果。
4. 默认要求已签名的 `sms.phone`。只有已核实项目使用历史登录载荷时，才开启「允许从账号字段读取手机号」。当前夹具覆盖登录格式，真实登录、换绑和短信 MFA 尚未验收。 [Send SMS Hook](https://supabase.com/docs/guides/auth/auth-hooks/send-sms-hook) · [HTTP Hook 响应和重试](https://supabase.com/docs/guides/auth/auth-hooks)

## SMTP 切换与回退

1. 新建 SMTP 连接，输入主机、端口、发件地址和 TLS 模式，再写入该连接的 SMTP 用户名与密码。支持隐式 TLS 和强制 STARTTLS，均校验证书。变更主机、端口或 TLS 模式时建立新连接，并写入其专属凭据。
2. 完成连接检查后，回到原场景，选择 SMTP 候选并用指定收件人试发。收到中继服务器受理后，使用这条试发记录启用绑定。SMTP 记录的引用是邮件 Message-ID；后台确认到中继受理为止。
3. 查看旧投递记录和原供应商回执。场景键、应用 SDK 入口和外部 Hook 地址保持不变。需要回退时重新核对旧连接有效性，用候选试发确认后显式应用。 [Nodemailer SMTP](https://nodemailer.com/smtp)
