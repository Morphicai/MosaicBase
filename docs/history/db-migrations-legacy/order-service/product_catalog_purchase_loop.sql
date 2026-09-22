-- 商品目录、订单快照和履约记录。
-- order-service 部署前执行；商品只允许下架，不提供物理删除。
CREATE TABLE IF NOT EXISTS `op_biz_product` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '商品ID',
  `product_code` varchar(100) NOT NULL COMMENT '稳定商品代码',
  `product_name` varchar(200) NOT NULL COMMENT '商品名称',
  `product_type` varchar(32) NOT NULL DEFAULT 'service' COMMENT '商品类型',
  `price` decimal(10,2) NOT NULL COMMENT '当前售价',
  `original_price` decimal(10,2) NOT NULL COMMENT '原价',
  `currency` char(3) NOT NULL DEFAULT 'CNY' COMMENT '货币代码',
  `status` enum('active','inactive') NOT NULL DEFAULT 'inactive' COMMENT '上架状态',
  `fulfillment_key` varchar(100) NOT NULL COMMENT '履约 handler key',
  `version` int NOT NULL DEFAULT 1 COMMENT '商品版本',
  `metadata` json DEFAULT NULL COMMENT '受控商品 metadata',
  `is_built_in` tinyint(1) NOT NULL DEFAULT 0 COMMENT '是否内置商品',
  `description` varchar(500) DEFAULT NULL COMMENT '商品描述',
  `create_date` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_date` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_product_code` (`product_code`),
  KEY `idx_product_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='订单域商品目录';

INSERT IGNORE INTO `op_biz_product`
  (`product_code`,`product_name`,`product_type`,`price`,`original_price`,`currency`,`status`,`fulfillment_key`,`version`,`metadata`,`is_built_in`,`description`)
VALUES
  ('CHARACTER_ALL_SERVER','全服角色','service',18.00,18.00,'CNY','active','multi-region-create-role',1,'{"demo":true}',1,'付费创建全服角色'),
  ('GUILD_SINGLE_SERVER','单服公会','service',0.00,0.00,'CNY','active','create-guild',1,'{"demo":true}',1,'免费创建单服公会'),
  ('GUILD_ALL_SERVER','全服公会','service',18.00,18.00,'CNY','active','create-guild',1,'{"demo":true}',1,'付费创建全服公会');

CREATE TABLE IF NOT EXISTS `op_biz_order_fulfillment` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '履约记录ID',
  `order_no` varchar(100) NOT NULL COMMENT '订单号',
  `product_code` varchar(100) NOT NULL COMMENT '商品代码快照',
  `fulfillment_key` varchar(100) NOT NULL COMMENT '履约 handler key 快照',
  `status` enum('pending','processing','succeeded','failed') NOT NULL DEFAULT 'pending' COMMENT '履约状态',
  `attempts` int NOT NULL DEFAULT 0 COMMENT '尝试次数',
  `last_error` varchar(500) DEFAULT NULL COMMENT '最近一次错误',
  `fulfilled_at` timestamp NULL DEFAULT NULL COMMENT '履约成功时间',
  `payload` json DEFAULT NULL COMMENT '履约上下文',
  `create_date` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_date` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_fulfillment_order_no` (`order_no`),
  KEY `idx_order_fulfillment_status_date` (`status`,`update_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='订单履约状态';
