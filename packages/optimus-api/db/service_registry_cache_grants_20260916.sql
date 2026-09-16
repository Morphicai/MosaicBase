-- 给已存在的库补 cache:read / cache:write 两个 grant。
--
-- `service_registry_trust_model.sql` 的那条 UPDATE 只在 `grants IS NULL` 时生效——
-- 那是"补列后第一次填充默认值"的一次性迁移,列已经有值的库不会再被那条语句碰到。
-- 新增 grant code 属于"给已经有值的行追加一项",需要单独一条幂等的迁移：
-- 用 JSON_CONTAINS 判断是否已经加过，避免重复执行时把同一个 grant 追加两次。
--
-- 执行方式(dev): docker exec -i morphixai-cms-db-1 mysql -uroot -p*** optimus --default-character-set=utf8mb4 < 本文件
--
-- 这里写死字面量而不是引用应用层常量:SQL 跑在应用之外,两边不一致时以
-- service-trust.constants.ts 的 GRANT_CODES/DEFAULT_GRANTS_BY_TRUST_LEVEL 为准。
UPDATE `op_sys_service_registry`
SET `grants` = JSON_ARRAY_APPEND(`grants`, '$', 'cache:read')
WHERE `trust_level` = 'first-party'
  AND `grants` IS NOT NULL
  AND NOT JSON_CONTAINS(`grants`, '"cache:read"');

UPDATE `op_sys_service_registry`
SET `grants` = JSON_ARRAY_APPEND(`grants`, '$', 'cache:write')
WHERE `trust_level` = 'first-party'
  AND `grants` IS NOT NULL
  AND NOT JSON_CONTAINS(`grants`, '"cache:write"');
