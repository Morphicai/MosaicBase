# Spec Delta

## Purpose

明确全站 sitemap 的聚合口径:默认站单一出口,注册命名空间根首期由默认站按注册投影列入,zone 自报页面级片段的机制随后补齐。

## ADDED Requirements

### Requirement: sitemap 由默认站单一出口聚合

全站 sitemap SHALL 由默认站唯一提供;数据源 SHALL 包含站点配置、文章清单与注册表的命名空间投影(启用注册且可索引的命名空间根,私有/调试图径除外);静态子页 SHALL 随其根的注册状态启停(根停用则根与子页都不列);MUST NOT 由各业务镜像各自发布 sitemap。

#### Scenario: 注册根进入 sitemap
- **WHEN** 启用含 `/docs/*` 的注册行后请求 sitemap
- **THEN** sitemap 包含 `/docs` 入口;停用该行后再次请求不包含

### Requirement: 页面级片段由 zone 自报(过渡期)

注册业务的页面级 URL 清单 SHALL 最终由各 zone 自报片段、默认站聚合;过渡期内默认站先覆盖站点配置、文章与注册根,片段协议在本变更后单独补充。

#### Scenario: 过渡期口径
- **WHEN** 部署含多页文档业务且片段协议尚未实现
- **THEN** sitemap 至少包含站点页、文章页与 `/docs` 根;文档子页缺失属已知过渡状态,不视为回归
