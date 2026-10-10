# Proposal

## Why

新后台只有服务 Demo，未迁移真实服务登记、探测、manifest 裁决、安装和事件。

## What Changes

- 按服务接入、运行状态、声明与安装、事件四个业务区呈现，避免把健康和声明拉取成功混为一谈。
- 优先 discovery key/baseUrl 简单登记，完整手动登记保留 scope/targets/entry/trust/grants；内置服务不能修改删除。

## Capabilities

### New Capabilities

- `service-ops-workspace`: 上述业务闭环。

## Impact

mosaic-admin 与 system/services、Gateway、manifest 和事件接口。
