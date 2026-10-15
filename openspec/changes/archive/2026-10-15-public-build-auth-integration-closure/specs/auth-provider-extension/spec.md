# Spec Delta

## ADDED Requirements

### Requirement: 插件拥有管理描述的本地化
插件 SHALL 可声明字段、帮助和方式名称的界面语言描述；平台 SHALL 按当前界面语言通用选择，缺失时采用插件默认描述。内置插件与自有Better Auth管理字段 SHALL 提供中英；管理员填写的来源/按钮业务名称 SHALL 不自动翻译。

#### Scenario: 切换界面语言
- **WHEN** 管理员在中文和英文切换插件配置界面
- **THEN** 已声明本地化的字段/帮助/方式名称随界面变化，字段键和值及运行身份不改变
