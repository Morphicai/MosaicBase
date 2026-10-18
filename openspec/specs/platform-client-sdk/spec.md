# platform-client-sdk Specification

## Purpose

为客户端和服务端统一封装上传、短链、环境查询及服务身份调用，复用平台既有接口和鉴权契约，减少各业务重复拼接请求与处理身份。

## Requirements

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

### Requirement: 统一的短链生成封装
`@mosaic-base/platform-client` SHALL 提供一个生成短链的方法，封装
`/system/short-link/client-shorten` 的调用契约。

#### Scenario: 生成短链
- **WHEN** 消费方调用 `platform-client` 的短链方法并传入目标参数与 remark
- **THEN** 方法返回短链 token 与**站点根相对路径**（形如
  `/public/short-link/resolve/<token>`），调用方无需自行拼接请求体格式

#### Scenario: 短链不被拼成绝对 URL
- **WHEN** 消费方需要一个可对外分发的绝对地址
- **THEN** SDK SHALL NOT 自行拼接域名——平台返回的就是相对路径，而该用哪个域名
  取决于分发渠道（站内/短信/二维码），只有消费方知道；消费方用环境信息里的
  `rootDomain` 自行拼接

### Requirement: 环境信息查询封装
`@mosaic-base/platform-client` SHALL 提供一个查询当前环境信息的方法，封装
`platform-environment-info` 提供的接口。

#### Scenario: 查询环境信息
- **WHEN** 消费方调用 `platform-client` 的环境信息方法
- **THEN** 方法返回 `{environment, rootDomain, cookieDomain}`

### Requirement: server-sdk 支持服务身份调用
`@mosaic-base/server-sdk` SHALL 新增对 service token 的签发与自省封装，与既有的
用户 token 委托模式并列。

#### Scenario: 使用服务身份调用平台能力
- **WHEN** 消费方需要以服务自身身份（而非某个用户的委托）调用平台能力
- **THEN** `server-sdk` 提供的方法能够签发/校验 service token，且与既有的
  admin/client token 处理逻辑互不干扰
