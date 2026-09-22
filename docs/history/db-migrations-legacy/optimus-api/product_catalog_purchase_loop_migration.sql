-- Existing installations: align product code capacity before order-service cutover.
ALTER TABLE `op_biz_order`
  MODIFY COLUMN `product_id` varchar(100) NOT NULL COMMENT '商品代码';

-- Existing installations: add the product snapshot column before order-service cutover.
ALTER TABLE `op_biz_order`
  ADD COLUMN `product_snapshot` json DEFAULT NULL COMMENT '下单时商品快照' AFTER `product_id`;
