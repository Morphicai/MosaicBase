# Design

## Context

以老后台实际行为、现有 API 与正式规范为依据，保留存量包名。

## Goals / Non-Goals

完成本变更业务闭环；AI 翻译、备份和整版发布继续延期。

## Decisions

1. 按服务接入、运行状态、声明与安装、事件四个业务区呈现，避免把健康和声明拉取成功混为一谈。
2. 优先 discovery key/baseUrl 简单登记，完整手动登记保留 scope/targets/entry/trust/grants；内置服务不能修改删除。
3. 状态读取要求 platform:service:read，治理写要求 write；菜单入口读取沿用登录即可的 Core 约定。
4. 复用 manifest 审批、安装重试、Gateway 回滚，维护字段归属，不让服务自声明授权自身。
5. 嵌入链路在后续 admin-embed-parity 独立验收。

## Risks / Trade-offs

历史勾选和编译成功不能证明业务闭环；以真实回读和浏览器验收为准。临时数据只放独立验收库。
