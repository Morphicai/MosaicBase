# wechat-client-authentication Specification

## Purpose

为微信网页和小程序提供服务端 code 交换认证，同时保留微信跨端身份标识的实际边界。

本规范随 `identity-source-method-application`（P3/3.3）从延期变更 `auth-local-identity-providers` 盘点入库——微信 Driver 已在统一链注册并随库交付，规范基线在此补齐。

## Requirements

### Requirement: 微信 code 认证

系统 SHALL 仅在服务端用 Connection 的受保护 AppSecret 交换网页或小程序的一次性 code。AppSecret、微信 access/refresh token 和 session_key SHALL NOT 返回浏览器、SDK 或 L2 服务。

#### Scenario: 小程序登录
- **WHEN** 小程序提交 wx.login 产生的一次性 code
- **THEN** 系统成功交换后产出 VerifiedExternalIdentity，且响应不含 session_key

### Requirement: 微信身份范围

系统 SHALL 在同一开放平台身份可用时优先使用 unionid；未提供 unionid 时 SHALL 使用当前微信应用范围内的 openid，且不得自动与其它应用 openid 合并。

#### Scenario: 缺少 unionid
- **WHEN** 微信认证结果仅含 openid
- **THEN** 系统将其视为该 Connection 的独立外部身份
