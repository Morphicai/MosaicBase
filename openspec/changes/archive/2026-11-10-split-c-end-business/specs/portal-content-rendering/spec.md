# Spec Delta

## MODIFIED Requirements

### Requirement: 通用品牌与固定导航

官网通用品牌名称与Logo SHALL 来自当前语言公开站点配置。壳的全局导航与页脚 SHALL 由注册/组合数据驱动并随业务启停联动,不属于站点配置;业务应用内部的导航与页脚 SHALL 由应用固定维护;站内内容链接 SHALL 带当前语言前缀,外部和不含译文页面链接 SHALL 保持原样。

#### Scenario: 修改品牌后生效
- **WHEN** 管理员修改语言名称或共享Logo并刷新对应语言页面
- **THEN** 页面使用当前语言的品牌,全局导航仍可用

#### Scenario: 站点内部链接保持语言
- **WHEN** 访客在en-US页面查看博客导航
- **THEN** 链接指向en-US前缀下的博客

#### Scenario: 启停联动
- **WHEN** 管理员停用某业务页面命名空间后刷新任意页面
- **THEN** 全局导航不再显示该业务入口,其余导航与页脚不受影响
