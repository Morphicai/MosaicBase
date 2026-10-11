# Design

## Context

seed-definitions 为干净安装唯一事实源；Auth bootstrap 和 builtin-subapps/core config 独立声明系统边界。现有体验库已保存自定义站点 copy/name，不能用新默认模板覆盖它。

## Goals / Non-Goals

新安装使用英文默认数据，现有未自定义的系统默认标签升级为英文。保留中文界面与中文文章译文，不批量翻译用户内容，不迁移包名/CLI/协议和身份标识。

## Decisions

1. 将默认元数据改成英文，不在请求时猜语言或转换旧名称；一次版本迁移按稳定主键及旧字段值限定更新，字段级保留自定义值。
2. 新站点 defaultSiteConfig 使用 en-US 优先，两版内容仍按 zh-CN/en-US 存储。已有站点的语言和 copy 不由迁移改写。
3. 服务声明与 bootstrap 标签同时更新；后台仅对新标准英文标题按界面语言显示，不翻译自定义菜单名。
4. 历史迁移与历史验收保留原文；当前 SQL 引导默认标签和 fixture 与新种子同步。

## Risks / Trade-offs

各引擎列转义/占位符沿用 portable-data；升级在短事务内执行，测试加载 Entity 元数据并验证自定义值与重复运行。回滚只逆向同范围的默认值，不伪造用户内容。

## Migration Plan

测试新安装与升级；构建共享包/Core/后台；停止本地 API，通过现有 TypeORM CLI 更新默认标签（构建产物可使用 dist/ormconfig），记录影响并恢复体验服务。文章、密码、角色授权和自定义站点指纹前后校验。
