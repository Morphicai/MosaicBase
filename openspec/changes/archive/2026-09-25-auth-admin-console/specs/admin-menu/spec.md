# Spec Delta

## MODIFIED Requirements

### Requirement: 三种可见性状态互斥且穷尽
每个菜单节点 SHALL 属于且仅属于以下四种状态之一：`public`（登录即可见）、
声明了 `requires`（按码判定）、`superAdmin`（仅系统超级管理员可见）、容器节点
（可见性由子节点决定）。`superAdmin` 节点 MUST 对应后端同等系统超级管理员授权，
不得仅依靠前端隐藏。

#### Scenario: 公开页面
- **WHEN** 节点声明 `public: true`
- **THEN** 任何已登录用户可见，不检查任何码

#### Scenario: 超级管理员页面
- **WHEN** 节点声明 `superAdmin: true`，当前用户权限为 `['*']`
- **THEN** 节点可见并可访问其路径

#### Scenario: 普通管理员访问超级管理员页面
- **WHEN** 节点声明 `superAdmin: true`，当前用户不具备超级管理员身份
- **THEN** 节点不在菜单中；直接访问其路径渲染「无权限」页而非 404

#### Scenario: 容器节点跟随子节点
- **WHEN** 容器节点自身不声明 `requires` 或 `superAdmin`，其子节点中至少一个可见
- **THEN** 容器可见，且只渲染可见的那些子节点

#### Scenario: 子节点全不可见时容器消失
- **WHEN** 容器的所有子节点都不可见
- **THEN** 容器本身也不渲染——容器没有 `path`，留下就是点不动的空壳
