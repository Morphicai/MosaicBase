# Proposal

## Why

用户暂时不需要旧“演示活动”子应用。它仍从默认服务种子进入菜单，并绑定旧基座地址和平台接口，清理页面不足以消除无效入口；新安装、已有测试库和接入说明都需要保持一致。

## What Changes

- 移除 demo-activity 页面/静态服务、默认登记、端口分配和权限命名空间。
- 通过现有 TypeORM 迁移清除该示例的登记、声明历史、词条配置和角色权限残留。
- 更新接入示例及工具引用；嵌入 SDK 使用自身真实测试，不再依赖旧演示。

## Capabilities

### Modified Capabilities

- `seed-governance`: 安装与升级后不再包含退役示例入口。

## Impact

只清理 demo-activity 模块；合伙人、营销、订单、独立 zone 示例和用户内容不纳入删除范围。历史迁移和验收保留当时事实。
