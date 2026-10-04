# auth-form-schema Specification

## Purpose
为认证适配器提供统一、可序列化且与框架无关的交互表单协议，使用户名密码、验证码、OTP、二维码、设备确认和跳转前置输入都能由适配器描述，并由默认或自定义 UI 完成闭环。

## Requirements

### Requirement: FormSchema 描述认证输入

认证适配器 SHALL 为 form 模式及其需要输入的可选 Challenge 返回版本化 FormSchema。FormSchema SHALL 支持字段 ID、展示标签、字段类型、必填、secret 标记、输入提示、选项、校验提示和可选语义标签。平台 SHALL NOT 假设字段一定叫 email、username、phone 或 password；custom-ui 不要求提供 FormSchema。

#### Scenario: 供应商返回邮箱密码
- **WHEN** Supabase 适配器返回邮箱密码方式
- **THEN** FormSchema 可以描述邮箱字段和密码字段，SDK/UI 根据 schema 渲染，不需要新增 Supabase 分支

#### Scenario: 供应商返回租户和验证码
- **WHEN** 适配器返回 tenant、account、password、captcha 字段
- **THEN** 默认 UI 和自定义 UI 都能按字段 ID 收集 values，平台不解析供应商专用字段含义

### Requirement: Schema 不执行远程代码

FormSchema SHALL 只包含 JSON 可序列化数据，不得包含 React/Vue 组件、JavaScript、远程脚本或远程图片作为执行依赖。未知字段类型 SHALL 交给部署时注册的本地 renderer，缺少 renderer 时 SHALL 显示明确不可用状态。

#### Scenario: 未注册字段 renderer
- **WHEN** 适配器返回一个当前 UI 未注册的字段类型
- **THEN** UI 不执行远程内容，显示该字段不可用并阻止提交

### Requirement: Challenge Schema 和状态

验证码、OTP、二维码和设备确认 SHALL 使用 `challenge` 交互。Challenge SHALL 返回短期 challenge ID、过期时间、状态和必要的安全展示数据；二维码 SHALL 优先返回不透明短期 payload，由 UI 本地生成二维码。平台 SHALL 支持 pending、scanned、confirming、confirmed、expired、rejected 等状态。

#### Scenario: OTP challenge
- **WHEN** 适配器返回 OTP challenge 和 code 字段
- **THEN** UI 展示 OTP 输入，SDK 提交 code，服务端消费一次性 challenge 并建立平台 Session

#### Scenario: QR challenge
- **WHEN** 桌面端开始二维码登录
- **THEN** UI 展示短期二维码并通过轮询、SSE 或等价订阅获知 confirmed/expired，二维码 payload 不包含长期 token 或密码

### Requirement: Adapter-owned validation

FormSchema 中的 validation SHALL 作为 UI 提示和服务端结构约束；最终字段语义、供应商密码规则、验证码验证和身份凭据校验 SHALL 由适配器/供应商完成。客户端校验失败或绕过不得替代服务端验证。

#### Scenario: 客户端绕过密码长度提示
- **WHEN** 客户端直接提交不满足供应商规则的密码
- **THEN** API 将 values 交给对应适配器，适配器或供应商拒绝认证，平台不建立 Session

### Requirement: FormSchema 支持 SSR 和多平台

FormSchema、Challenge 状态和字段 values SHALL 不依赖 DOM、window、React 或供应商 SDK。SSR 可以读取公开 schema 渲染页面骨架；浏览器和 React Native 可以使用各自 renderer 完成提交和状态订阅。

#### Scenario: SSR 首屏
- **WHEN** 服务端请求公开认证配置
- **THEN** SSR 可以获得安全的 FormSchema，不读取密码或供应商 token，并将 schema 传给客户端继续完成交互
