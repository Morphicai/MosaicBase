## ADDED Requirements

### Requirement: Commerce 买家店铺可由管理员确认开通

Commerce SHALL 在 ESMApp 应用设置提供预填 `/shop` 的店铺开通流程。操作 SHALL 复用平台服务目录审批权限和 Commerce App 写权限，供有权读取身份应用目录的管理员确认公开路径、Mosaic App 和买家 Realm。

#### Scenario: 审批后开放店铺

- **WHEN** 管理员确认开通路径，并绑定有效的 Mosaic App 和买家 Realm
- **THEN** 系统 SHALL 使用已注册的 order-service 生成或复用 Page-only Zone，将店铺路径转发到 `/storefront`，保存 App 绑定并显示公开店铺地址
- **AND** 商品发布与支付渠道配置 SHALL 由各自的操作处理

#### Scenario: 未审批或入口冲突

- **WHEN** 管理员查看开通表单，或者提交涉及越权、停用入口、路径冲突或过期 App 修订的配置
- **THEN** 系统 SHALL 保留现有设置并拒绝有冲突的写入。只查看 SHALL 不开放入口

#### Scenario: 商务应用绑定可重试

- **WHEN** 入口登记完成后绑定失败，且入口仍与已批准的路径和目标一致
- **THEN** 管理员重新提交 SHALL 能复用该入口并保存绑定，现有运营权限、币种及销售状态 SHALL 保持
