# T17外部应用与扩展包交付

## Why

现有Notes、生成器和MF证明仓库内接入，但生成器限制workspace目录，包有workspace依赖。需要从真正独立目录安装制品、构建并部署应用，检验开发者是否能够独立扩展Mosaic。

## What Changes

- 交付含实际包tarball、依赖闭包、类型、必要启动胶水、双端MF资产说明与校验清单的开发制品包；不假定公共npm已有版本。
- 独立生成器/模板可写入新外部目录，拒绝覆盖，不包含平台源码路径、Entity、业务库或秘密。
- 从外部项目构建业务应用与独立SDK扩展package，经Shell MF运行消费；独立容器走通登记/登录/CRUD/发布/重启/更新/停用。
- 以结果更新文档和应用开发Skill；不公开发布npm/镜像，不自动部署到用户服务器，不实现同页module微前端或版本兼容治理。

## Capabilities

### New Capabilities

无；扩展现有业务规范，避免建立重复能力。

### Modified Capabilities

- `application-extension-reference`：增加仓库外制品、生成、独立部署及Agent复现要求。

## Impact

应用生成器、制品打包/许可/依赖清单、Shell启动入口、示例模板/独立Docker、文档与Skill；复用现有Gateway/Auth/配置和MF协议。

调研依据、顺序与非目标见[总方案](../../../../docs/history/research/BUSINESS_IMPROVEMENT_PLAN_2026-10-19.md)。本变更已按任务实施；实际范围见tasks及verification，不以方案代替交付。
