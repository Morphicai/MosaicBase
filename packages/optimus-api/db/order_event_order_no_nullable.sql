-- Existing installations: malformed or encrypted callbacks must still be traceable
-- even when the order number cannot be extracted before provider verification.
ALTER TABLE `op_biz_order_event`
  MODIFY COLUMN `order_no` varchar(100) DEFAULT NULL COMMENT '订单号（无法解析的回调允许为空）';
