# Spec Delta

## ADDED Requirements

### Requirement: 站点配置比较编辑基线

站点管理读取 SHALL 返回`{config, revision}`，保存 SHALL 明确提交`{config, expectedRevision, confirmation?}`且不自动补当前修订；陈旧保存409保留输入。媒体引用检查与配置提交 SHALL 保持原子，公开SiteSDK形状不包含管理包装或秘密。

#### Scenario: 旧SEO表单
- **WHEN** A修改品牌后B保存旧页面的SEO整份配置
- **THEN** B被拒绝，A的品牌保持；B明确加载/调整后可提交

#### Scenario: 公开SDK保持
- **WHEN** 管理保存使用含修订的控制协议
- **THEN** 匿名SiteSDK仍获得既有ResolvedSiteConfig，品牌/SEO和语言真实生效

### Requirement: 禁用语言先确认真实影响

关闭有已发布内容的语言 SHALL 展示当前基线和候选对应的影响并要求确认；确认内容发生变化 SHALL 拒绝过期提交，不删除文章或把原语言URL回退为其他语言。

#### Scenario: 影响发生变化
- **WHEN** 查看禁用语言影响后，该语言又发布一篇文章
- **THEN** 提交要求重新查看当前影响；原站点配置在确认前不变化
