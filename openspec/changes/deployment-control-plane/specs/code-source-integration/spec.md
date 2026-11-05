# Spec Delta

## Purpose

代码源接入:代码在哪、怎么拉。GitHub App / GitLab / 内置 forge / 通用兜底四形态,凭据统一进密钥管理,供应商拉代码统一走平台下发的 Deploy Key。

## ADDED Requirements

### Requirement: 四种代码源形态

控制面 SHALL 支持四种代码源:GitHub App、GitLab 应用、内置 forge(可选 sidecar)与通用兜底(公开仓 URL / 任意宿主 Deploy Key)。所有代码源凭据 SHALL 存入密钥管理,平台记录只存引用。仓内协作(PR / Issue / review)SHALL 深链代码托管原生界面,不在平台内实现。

#### Scenario: 通用兜底零配置可用

- **WHEN** 用户以公开仓 URL 注册应用来源
- **THEN** 无需任何凭据即可建立代码源并完成部署

### Requirement: GitHub App 两段接入

GitHub 接入 SHALL 走 App Manifest 两段流程:先创建 App(私钥与 webhook secret 自动回传进密钥管理),再引导安装到组织/仓库;只有完成安装后才 SHALL 提供仓库选择器与 webhook。webhook 验签 SHALL 执行;实例不公网可达时 SHALL 明确提示退化为手动触发。

#### Scenario: 创建不等于安装

- **WHEN** 管理员完成 App 创建跳转但尚未安装到组织
- **THEN** 仓库选择器不可用,界面引导完成安装步骤

### Requirement: GitLab 分档接入

GitLab 接入 SHALL 按实例类型分档:自建实例(任意 license)与付费档可用 OAuth application 或 Project/Group Access Token;gitlab.com 免费档 SHALL 以 OAuth application 为主路径,PAT 为兜底,界面 SHALL 明示 PAT 绑定个人账号的限制。自建实例 SHALL 支持配置 baseUrl。

#### Scenario: 免费档引导正确路径

- **WHEN** 管理员为 gitlab.com 免费档账号配置 Access Token
- **THEN** 界面说明该档不支持并引导 OAuth 路径

### Requirement: 统一 Deploy Key 下发

供应商拉取私有仓库 SHALL 统一使用平台生成并下发的 Deploy Key:平台生成密钥对,私钥经供应商契约的 git-deploykey 形态注入供应商,公钥注册到代码源;代码源凭据(如 GitHub 安装 token)SHALL NOT 传递给供应商。

#### Scenario: 私有仓部署不泄漏代码源凭据

- **WHEN** 部署一个 GitHub 私有仓应用
- **THEN** 供应商侧只出现平台下发的 Deploy Key,供应商配置中不存在 GitHub App 凭据

### Requirement: 内置 forge 可选

内置 forge SHALL 以可选 compose profile 提供,默认安装不包含;forge 账号 SHALL 独立于平台账号,不打通;同信任域下 forge webhook 可在安装时自动注册。

#### Scenario: 默认安装无 forge

- **WHEN** 以默认 compose(不勾选 forge profile)安装
- **THEN** 无 forge 容器运行,代码源其余形态不受影响
