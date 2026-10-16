## ADDED Requirements

### Requirement: 多供应商对象存储遵守相同媒体契约
系统 SHALL 支持配置RustFS、Cloudflare R2、Supabase Storage、AWS S3和火山引擎TOS作为活动对象存储，继续支持本地和阿里云OSS。对象上传、原图/缩略图读取、删除和元数据 SHALL 遵守平台既有授权及字节语义，底层桶 SHALL 保持私有。

#### Scenario: 公开与私有媒体
- **WHEN** 部署者选择受支持的对象存储并上传公开和私有媒体
- **THEN** 已登记公开对象可经平台读取正确字节，匿名不能读取私有或未登记对象，拥有者可读取自己的私有原图和缩略图

#### Scenario: 配置错误与后端故障
- **WHEN** 必需配置缺失、供应商未知、凭据无效或存储网络失败
- **THEN** 系统明确报告失败且不泄露凭据，不静默改用本地目录或将拒绝访问当作文件不存在

#### Scenario: 移除MinIO运行接口
- **WHEN** 部署者仍使用MinIO provider或请求不匹配当前后端的对象
- **THEN** 请求明确失败，不保留旧名称别名或自动修改旧对象记录
