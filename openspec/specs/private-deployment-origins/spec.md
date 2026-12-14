# private-deployment-origins Specification

## Purpose
应用在仓库内声明 Core 用于健康、应用声明和身份回读的 HTTP 源站 URL。开发者负责源站可达性，供应商代理域名和 Portal 公开路由分别按原流程配置。

## Requirements

### Requirement: 应用声明可达源站

部署声明 SHALL 接受按环境指定的 HTTP 或 HTTPS 根源站 URL，包括容器主机名、IP、域名和端口。源站配置 SHALL 独立于供应商域名。系统 SHALL 支持只指定源站，及同时指定源站和供应商域名的部署声明。

#### Scenario: 通过 Docker 主机名访问源站

- **WHEN** 应用为目标环境声明 `http://orders:3000` 并经有权限的操作者提交部署
- **THEN** Core 在供应商应用启动后用该协议、主机和端口请求应用，无需为该应用生成域名

#### Scenario: 环境已有显式代理域名

- **WHEN** 声明同时指定源站 URL 和代理域名
- **THEN** 供应商收到配置的代理域名，Core 使用该环境声明的源站 URL

### Requirement: 显式源站的运行验证

Core SHALL 使用部署时的源站快照核验健康、应用声明和部署身份，并保留既有 Portal 路由审批。运行验证失败 SHALL 提供可区分的错误信息，并保留已有批准版本。

#### Scenario: 新源站无法访问

- **WHEN** 声明地址在部署后无法解析、连接或通过应用健康检查
- **THEN** 部署回执标示对应失败且新声明不能替换已批准路由

#### Scenario: 历史应用继续发布

- **WHEN** 旧应用继续使用仅含供应商域名的声明
- **THEN** 发布和回读沿用供应商源站结果，继续适用既有的运行验证与审批规则
