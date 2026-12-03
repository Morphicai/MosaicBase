## MODIFIED Requirements

### Requirement: 默认部署保持简单且能够完成首次安装
标准CMS部署 SHALL 默认运行Core、Portal、独立 Default Site 和 Admin，使用SQLite、local媒体和数据库认证状态，不要求Redis或独立制品服务。部署入口 SHALL 为缺少的参考应用建立初始服务/MF映射，保留管理员已保存选择及停用状态。服务身份 SHALL 只按消费者单独交付，平台主密钥不得进入Portal/业务应用或公开描述。

#### Scenario: 空卷安装与真实使用
- **WHEN** 从空卷启动生产镜像并完成Setup、自设管理员和真实验证码登录
- **THEN** 后台能够发布内容/图片/词条，默认站通过公开browser和内部Node MF实际读取；安装前的存活检查不依赖已完成Setup

#### Scenario: 保留卷重建
- **WHEN** 使用相同候选镜像、稳定秘密和已有持久卷重建容器
- **THEN** 已发布内容、图片字节、词条、认证、应用映射和适用业务数据仍保留，草稿/私有/越权和停用入口仍被拒绝，部署初始值不覆盖后台选择
