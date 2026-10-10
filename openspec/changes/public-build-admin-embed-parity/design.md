# Design

## Context

以老后台实际行为、现有 API 与正式规范为依据，保留存量包名。

## Goals / Non-Goals

完成本变更业务闭环；AI 翻译、备份和整版发布继续延期。

## Decisions

1. 复用服务目录树，按统一 permission matches 过滤菜单；直达路由独立门控。
2. 浏览器加载同源 /admin/{scope}/，不暴露子服务内部地址。
3. HttpOnly 主会话不交给子应用；提供针对指定服务的短期嵌入身份，通过定向握手下发；introspect 保持目标服务权限检查。
4. 校验 origin/source/协议版本，刷新受目标 scope 限制；传递当前 locale/theme。
5. 优先现有 iframe 协议，不新增 module loader；既有 module 微前端任务保留未完成事实。

## Risks / Trade-offs

历史勾选和编译成功不能证明业务闭环；以真实回读和浏览器验收为准。临时数据只放独立验收库。
