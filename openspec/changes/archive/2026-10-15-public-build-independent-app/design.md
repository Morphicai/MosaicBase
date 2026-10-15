# Design

## Context

服务目录每行只有一个entryType；Gateway可以将多个scope的target指向同一已登记服务。主Portal按TTL取得zone路径，再重写至Gateway；每次实际路由仍校验enabled。后台embed会签发目标服务限定的120秒身份。

## Decisions

1. 示例为独立Node应用，官方SDK是唯一平台依赖，不导入Core实体/模块。Node22内置SQLite（实验状态，已在当前22.22.1验证）用独立文件和事务user_version迁移；此示例不扩大平台数据库支持矩阵。
2. root manifest声明zone，管理子路径manifest声明embed。部署者登记主服务key/scope及管理入口key/scope，后者admin target指向主服务/manage。两条目录是当前单entryType的真实约束，不为示例新增元模型。
3. public页面只读已发布记录、可选读取SiteSDK与I18nSDK的品牌/局部文案；失败可见降级，不把私有记录放HTML/API。管理页通过admin-embed获取身份；后端ServerSDK实时自省且分read/write权限。
4. 业务路由验证SDK签名GatewayContext及正确Plane/audience；仅凭伪造同名头或直连端口不能调用业务。健康/manifest/幂等安装是内部基础接口，部署必须限制端口可达性；不声称当前安装协议已有远程调用身份。
5. 输入有体积/类型/长度/ID检查、SQL参数绑定、HTML转义，错误不给堆栈/秘密；管理请求不凭Cookie授权。签名上下文用于入口，真正写权限仍实时自省。
6. 生产后台+真实Core/临时平台库与独立应用库的串行浏览器阶段，直接页面/API和宿主受控管理均验；重启相同应用DB数据保留，删除应用不清平台数据。

## Risks / Trade-offs

- 当前C页面同源zone适用于受信任页面代码；third-party的管理页仍opaque，但不把同源公开JS当成完整隔离。示例C页使用服务端HTML，无第三方执行脚本。
- SQLite同步API适合最小单进程示例，不是多节点容量承诺；未来应用自行选择数据库及迁移工具。
- 安装端点没有平台身份协议，当前仅执行幂等schema就绪检查；内部网络约束须在真实部署验收，不公开基础端口。
