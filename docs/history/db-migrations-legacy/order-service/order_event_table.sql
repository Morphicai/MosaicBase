-- 订单域不可变事件表。
-- 由 order-service 部署前执行；只追加，不提供更新/删除接口。
CREATE TABLE IF NOT EXISTS `op_biz_order_event` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '事件ID',
  `order_no` varchar(100) DEFAULT NULL COMMENT '订单号（无法解析的回调允许为空）',
  `provider_code` varchar(50) DEFAULT NULL COMMENT '支付供应商代码',
  `event_type` varchar(64) NOT NULL COMMENT '订单事件类型',
  `status_before` varchar(32) DEFAULT NULL COMMENT '变化前状态',
  `status_after` varchar(32) DEFAULT NULL COMMENT '变化后状态',
  `success` tinyint(1) NOT NULL COMMENT '事件是否成功',
  `reason` varchar(500) DEFAULT NULL COMMENT '失败或补充原因',
  `payload` json DEFAULT NULL COMMENT '订单系统筛选后的上下文',
  `create_date` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '事件时间',
  PRIMARY KEY (`id`),
  KEY `idx_order_event_order_date` (`order_no`, `create_date`),
  KEY `idx_order_event_type_date` (`event_type`, `create_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='订单域不可变事件';
