-- Existing installations: change the legacy unused integer field into the provider code.
ALTER TABLE `op_biz_order`
  MODIFY COLUMN `pay_type` varchar(50) DEFAULT NULL COMMENT '支付供应商代码';
