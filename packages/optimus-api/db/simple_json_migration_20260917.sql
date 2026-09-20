-- database-resilience-abstraction 任务 4.5:simple-json 字段物理列类型对齐
--
-- 背景:任务 4.1 已把下面 21 个字段的 entity 定义从 `type: "json"` 改成
-- `type: "simple-json"`。这只改变了 TypeORM 应用层的读写方式(JSON.stringify()/
-- JSON.parse() 而非依赖 MySQL 原生 JSON 类型),不会自动改变 MySQL 生产库里
-- 这些列**已经存在的物理类型**——如果生产库当前物理类型还是原生 `json`,
-- entity 定义(simple-json)与数据库物理类型(json)就会长期不一致,容易让人
-- 误以为"数据库层面也已经是纯文本列"。本迁移把这 21 个字段的物理列类型
-- 也改成 TEXT,消除这种认知偏差,同时避免以后任何 schema 比对工具/
-- `synchronize` 误判出一份多余的 diff。
--
-- 这是一次性、可选的迁移(tasks.md 任务 4.5 标记为 `*`):
-- - dev/test 环境的全新建表走 `synchronize`,新表从一开始就是 TEXT,不需要这份迁移
-- - 本迁移只服务于"生产环境这些列已经建成 json 类型、且已经有数据"这一个场景
-- - 执行前请先确认目标环境确实需要这次物理类型对齐——如果生产环境还没有
--   部署过任务 4.1 的 entity 改动,可以先不执行,等真正需要时再跑
--
-- 不需要额外的数据迁移脚本:MySQL 原生 `json` 列存储的内容本身就是合法的
-- JSON 文本,改成 `TEXT` 后原有数据原样保留,应用层 `JSON.parse()` 能照常
-- 解析,这里只是列类型定义变更,不涉及数据格式转换。
--
-- `MODIFY COLUMN` 本身是幂等操作,重复执行不会报错(只是重复设置成同样的
-- 类型),可以安全地重复跑。
--
-- 执行方式(dev): docker exec -i morphixai-cms-db-1 mysql -uroot -p*** optimus --default-character-set=utf8mb4 < 本文件
--
-- 涉及的 21 个字段(表名/列名已逐一核对各自 entity 文件里 @Entity()/@Column()
-- 的实际取值,不是从属性名猜测转换规则得来):

-- ----------------------------
-- 1. op_sys_service_event.payload
-- ----------------------------
ALTER TABLE `op_sys_service_event`
  MODIFY COLUMN `payload` TEXT DEFAULT NULL COMMENT '事件载荷';

-- ----------------------------
-- 2. op_biz_order.extras_params
-- ----------------------------
ALTER TABLE `op_biz_order`
  MODIFY COLUMN `extras_params` TEXT DEFAULT NULL COMMENT '扩展参数（JSON格式）';

-- ----------------------------
-- 3. op_biz_client_user_external_account.extra_data
-- ----------------------------
ALTER TABLE `op_biz_client_user_external_account`
  MODIFY COLUMN `extra_data` TEXT DEFAULT NULL COMMENT '扩展数据';

-- ----------------------------
-- 4. op_biz_client_user.extra_data
-- ----------------------------
ALTER TABLE `op_biz_client_user`
  MODIFY COLUMN `extra_data` TEXT DEFAULT NULL COMMENT '扩展数据';

-- ----------------------------
-- 5. op_sys_article_version.cover_images
-- ----------------------------
ALTER TABLE `op_sys_article_version`
  MODIFY COLUMN `cover_images` TEXT DEFAULT NULL COMMENT '封面图片数组';

-- ----------------------------
-- 6-7. op_sys_service_manifest_history.manifest / ignored_fields
-- ----------------------------
ALTER TABLE `op_sys_service_manifest_history`
  MODIFY COLUMN `manifest` TEXT DEFAULT NULL COMMENT '该修订的自声明字段',
  MODIFY COLUMN `ignored_fields` TEXT DEFAULT NULL COMMENT '被忽略的平台裁决字段及原因。拉取模式没有回给子应用的通道,只能在这里给管理员看';

-- ----------------------------
-- 8. op_sys_form_schema.schema_json
-- ----------------------------
-- 该列原定义为 NOT NULL(无默认值),迁移后保持 NOT NULL,不放宽约束。
-- 判断说明:表单 schema 定义理论上可以包含较多字段/嵌套结构,如果未来出现
-- 复杂表单导致单条 schema 超过 TEXT 的 64KB 上限,应改用 LONGTEXT——本次
-- 按任务描述要求使用 TEXT,暂无证据显示现有数据接近这个上限。
ALTER TABLE `op_sys_form_schema`
  MODIFY COLUMN `schema_json` TEXT NOT NULL COMMENT '表单结构定义,协议见 form 模块 schema-validator';

-- ----------------------------
-- 9-13. op_sys_service_registry.api_path_prefixes / grants / manifest /
--        manifest_pending / manifest_pending_fields
-- ----------------------------
-- manifest/manifest_pending 存的是子应用自声明的 manifest 字段全集,理论上
-- 可以随子应用暴露的资源数量增长——如果未来某个子应用的 manifest 明显变大
-- 接近 TEXT 的 64KB 上限,应改用 LONGTEXT。本次按任务描述要求使用 TEXT,
-- 现有子应用数量和 manifest 复杂度均远低于这个量级。
ALTER TABLE `op_sys_service_registry`
  MODIFY COLUMN `api_path_prefixes` TEXT DEFAULT NULL COMMENT 'C 端 API 代理路由前缀(可多个),唯一性应用层校验',
  MODIFY COLUMN `grants` TEXT DEFAULT NULL COMMENT '该服务被授予的平台能力(服务的权限码,与用户权限码体系独立)',
  MODIFY COLUMN `manifest` TEXT DEFAULT NULL COMMENT '当前生效的 manifest(仅自声明字段,平台裁决字段不落库)',
  MODIFY COLUMN `manifest_pending` TEXT DEFAULT NULL COMMENT '最近一次待管理员裁决的自声明',
  MODIFY COLUMN `manifest_pending_fields` TEXT DEFAULT NULL COMMENT '待裁决字段及前后值';

-- ----------------------------
-- 14. op_sys_form_entry.data_json
-- ----------------------------
-- 该列原定义为 NOT NULL(无默认值),迁移后保持 NOT NULL。
-- 判断说明同 schema_json:单次表单提交内容理论上可以较大,如果未来出现
-- 明显超过 TEXT 上限的提交内容应改用 LONGTEXT,本次按任务描述要求使用 TEXT。
ALTER TABLE `op_sys_form_entry`
  MODIFY COLUMN `data_json` TEXT NOT NULL COMMENT '提交数据,key对应schema字段key';

-- ----------------------------
-- 15-16. op_sys_operation_log.before_data / after_data
-- ----------------------------
ALTER TABLE `op_sys_operation_log`
  MODIFY COLUMN `before_data` TEXT DEFAULT NULL COMMENT '操作前数据',
  MODIFY COLUMN `after_data` TEXT DEFAULT NULL COMMENT '操作后数据';

-- ----------------------------
-- 17. op_sys_category.config
-- ----------------------------
-- 判断说明:分类配置目前只存少量键值对(如封面图数量上限/版本数上限),
-- 数据量远低于 TEXT 上限,按任务描述要求使用 TEXT。
ALTER TABLE `op_sys_category`
  MODIFY COLUMN `config` TEXT DEFAULT NULL COMMENT '分类配置';

-- ----------------------------
-- 18. op_sys_short_link.extra
-- ----------------------------
ALTER TABLE `op_sys_short_link`
  MODIFY COLUMN `extra` TEXT DEFAULT NULL COMMENT '扩展字段（JSON格式）';

-- ----------------------------
-- 19-20. op_sys_article_operation_log.beforeData / afterData
-- ----------------------------
-- 注意:这两列的实际列名是驼峰 `beforeData`/`afterData`(entity 未指定
-- @Column({ name: ... }),本仓库未配置全局 snake_case 命名策略,TypeORM
-- 默认按属性名原样建列),不是 `before_data`/`after_data`。
ALTER TABLE `op_sys_article_operation_log`
  MODIFY COLUMN `beforeData` TEXT DEFAULT NULL COMMENT '操作前数据',
  MODIFY COLUMN `afterData` TEXT DEFAULT NULL COMMENT '操作后数据';

-- ----------------------------
-- 21. op_sys_dictionary_collection.schema
-- ----------------------------
ALTER TABLE `op_sys_dictionary_collection`
  MODIFY COLUMN `schema` TEXT DEFAULT NULL COMMENT '数据结构定义（JSON Schema）';
