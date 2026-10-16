## ADDED Requirements

### Requirement: 可选对象存储部署与实际验收边界明确
默认安装 SHALL 继续使用local而无需额外对象存储容器。选择RustFS时 SHALL 提供固定版本Docker、独立数据卷、私有桶和重建验证；托管入口 SHALL 接受受支持的S3配置并区分本地真实服务、协议测试及各云账号实际验收。

#### Scenario: RustFS独立部署
- **WHEN** 在新数据卷上配置RustFS并上传文件后保留卷重建
- **THEN** 服务可用且对象字节保留，文件权限由平台校验，存储密钥不下发到浏览器

#### Scenario: 云端未验收
- **WHEN** 只完成本地RustFS和协议测试，未提供某云服务受保护配置
- **THEN** 文档与任务保持该云实际连接/上传/访问待验，不宣称全部供应商已经真实验收
