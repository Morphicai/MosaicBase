# Proposal

## Why

独立应用已通过真实Gateway/后台/持久化验证，需要把可复用的接入方法交给Codex等使用，避免新增应用修改核心、共享数据库或复造认证。Skill应复用当前参考与规范，并用一次实际生成/接入证明可用。

## What Changes

- 新增仓库级mosaic-app-development Skill，按用户业务选择路由/SDK/数据归属与验收，不强行限定所有应用为示例技术栈。
- 提供从当前参考应用生成新workspace包的确定性脚本，生成独立名称/配置与注册JSON，不复制数据、环境秘密或依赖缓存，不自行登记线上服务。
- 实际按Skill生成新应用、运行其测试并用当前真实基座完成接入/发布/权限/重启演练。

## Capabilities

### Modified Capabilities

- `application-extension-reference`: 提供可复现的Agent应用开发入口与隔离生成流程。

## Impact

仓库Skill/生成脚本、应用接入指南和可复用验收参数。无线上写入、无全局Codex配置或秘密值。
