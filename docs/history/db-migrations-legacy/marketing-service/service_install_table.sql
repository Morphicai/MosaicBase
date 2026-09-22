-- op_biz_service_install:subapp-lifecycle-protocol 的 install 端点标记表。
-- 只有一行(key='marketing-service'),回答"这个服务的安装动作有没有跑过一次"。
-- 不是业务种子数据表——真正的角色/权限/初始配置种子数据是独立的产品决策,
-- 这张表只用来让 Install_Reconciler 判断的 installStatus 从 not_declared
-- 变成 installed 这条协议链路真的能跑通(见 subapp-lifecycle-protocol
-- requirements.md Requirement 8 与"已知不在本 spec 范围内"一节)。
-- 执行方式(dev): docker exec -i morphixai-cms-db-1 mysql -uroot -p*** optimus --default-character-set=utf8mb4 < 本文件
CREATE TABLE IF NOT EXISTS `op_biz_service_install` (
  `key` varchar(50) NOT NULL COMMENT '固定值:marketing-service',
  `install_version` int NOT NULL COMMENT '对应 optimus-manifest.json 里 install.version',
  `installed_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='subapp-lifecycle-protocol install 端点标记表';
