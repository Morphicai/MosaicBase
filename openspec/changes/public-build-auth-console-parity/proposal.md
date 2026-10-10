# Proposal

## Why

新后台只支持连接检测和启停，缺老控制台的来源接入、项目发布和高级治理。

## What Changes

- 复用旧后台认证来源、项目登录、高级设置三组业务任务；保留供应商 panelKey 协议，以 catalog 字段渲染表单。
- 来源分 integration 与 connection，不将二者混成一个供应商状态；凭据仅写，保存后清空输入。

## Capabilities

### Modified Capabilities

- `auth-admin-console`: 上述业务闭环。

## Impact

mosaic-admin 与现有 auth/control、auth/onboarding、auth-sdk/Auth UI。
