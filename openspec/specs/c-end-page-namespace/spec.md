# c-end-page-namespace

## Purpose

C 端页面命名空间契约:业务应用以 pathPattern 注册接入 Portal 分发,壳(默认站)兜底未注册请求。本规格由 consolidate-c-end-apps 归档建立(一应用多命名空间与演示行语义);拆分期的注册/匹配/保留路由基础契约随 split-c-end-business 归档并入。

## Requirements

### Requirement: 一个应用可承载多个命名空间

一个业务应用 SHALL 能以多行注册承载多个命名空间:身份行 key 与应用 `MOSAIC_SERVICE_KEY`/federation `ownerServiceKey` 同名并承载第一个命名空间,其余命名空间各占一行分发行、共用 `baseUrl`、按行独立启停;应用数量不等于命名空间数量。

#### Scenario: 多命名空间单应用
- **WHEN** 应用以身份行注册 `/:locale/blog/*`,再以分发行注册 `/docs/*` 与 `/activity/*`,共用同一 baseUrl
- **THEN** 三组 URL 各自命中同一应用的不同页面集,停用其中一行只影响该命名空间,导航按行启停联动

### Requirement: 演示与内部路由仅分发不进导航

演示页面与内部路由 SHALL 以无 menuTitle 的注册行接入(命名空间根不在产品文案表中):分发生效、URL 可访问,但 MUST NOT 出现在全局导航;停用注册行即下线。

#### Scenario: 演示页不进导航
- **WHEN** 注册 `/design-system-demo(/*)` 且 menuTitle 为空
- **THEN** 该 URL 经分发可达,全局导航不出现该入口;停用注册行后该 URL 回落默认站 404
