## MODIFIED Requirements

### Requirement: 统一的 OSS 上传封装
`@mosaic-base/platform-client` SHALL 提供一个上传文件的方法，内部处理鉴权 token 的
传递与 optimus-api 的 `/files/client-upload` 契约，调用方无需自行拼接 HTTP 请求或选择厂商。上传 SHALL 接收或为本次调用生成稳定操作标识，返回明确文件身份和平台访问地址；失败 SHALL 区分进行中、清理待处理、权限、配置冲突与目标不可用，不自动更换供应商或重放写入。

#### Scenario: 上传文件
- **WHEN** 消费方调用 `platform-client` 的上传方法并传入文件内容与调用者的
  clientAccessToken
- **THEN** 方法内部完成向 optimus-api 的 HTTP 调用并返回文件访问 URL，调用方
  不需要知道具体的接口路径或请求头格式

#### Scenario: 明确重试和请求隔离
- **WHEN** 使用者对同一文件使用同一上传标识重试，或另一主体使用相同标识
- **THEN** 前者获得同一已完成结果或明确进行状态；后者不读取/覆盖他人结果，客户端不需要厂商凭据

#### Scenario: 默认连接改变
- **WHEN** 平台变更新上传默认连接而业务继续使用同一SDK
- **THEN** SDK返回新文件的稳定平台地址，已有文件地址继续可读，无需引入新的供应商SDK
