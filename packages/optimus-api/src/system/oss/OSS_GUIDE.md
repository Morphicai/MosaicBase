# Core 存储Provider接入

面向站点使用者的上传、预览、复制、文章选图及公私访问见[媒体指南](../../../../../docs/MEDIA.md)。本页说明底层Provider边界，不把原始文件上传等同于完整媒体业务。

## 默认与实现入口

[配置加载器](config/config-loader.ts)默认选择local，生产CMS将STORAGE_DATA_DIR指向持久化媒体卷；本地未配置时使用Core工作目录下的data/media。可选RustFS、R2、Supabase S3、AWS S3、TOS及Aliyun需要各自的显式配置和验收，见[存储指南](../../../../../docs/STORAGE.md)；memory不提供跨重启持久化。

[StorageFactory](factory/storage.factory.ts)创建Provider，[IStorageService](interfaces/storage.interface.ts)定义上传、下载、删除、临时URL及对象查询等契约。新增Provider需核对调用方实际使用的方法和异常，不能只实现上传后返回一个URL。

## 文件路径和业务权限

[LocalStorageService](local-storage.service.ts)的文件路径为dataDir/environment/business/fileKey，原图真实落盘；admin-media图片的缩略图采用同一key加.__thumb.jpg。不同Provider不保证相同物理路径，不照搬旧文档的权限目录或云服务缩略图路径。

Provider返回存储key/URL不代表文件已经公开。媒体记录、公开/私有授权、引用删除和文章发布由媒体业务与读取接口处理；不能用raw Provider上传绕开这些流程，也不能仅依据路径里是否有private判断访问权限。

## 验证与限制

使用明确范围的临时文件检查实际字节、MIME、公开/私有拒绝、预览/下载、缩略图和引用生命周期，重启后继续核对。配置或方法存在不代表额外云存储组合已获得当前生产支持。

默认部署、持久化与跨实例恢复限制见[自部署](../../../../../docs/SELF_HOSTING.md)和[基础设施](../../../../../docs/INFRASTRUCTURE.md)。完整备份恢复仍延期，不将对象上传成功作为恢复验收。
