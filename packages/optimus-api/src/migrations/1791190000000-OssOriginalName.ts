import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

const TABLE = "op_sys_oss";
const COLUMN = "original_name";

/**
 * 媒体记录保存上传时的原始文件名（UTF-8）。
 *
 * 存储键名（`ossKey` / `file_key`）只允许 `[A-Za-z0-9._-]`，中文会被替换成下划线，
 * 所以原先库里既没有原名、列表也没法显示或搜索它。键名保持不变（路径安全），
 * 原名单独存放，只用于展示与搜索，不参与任何路径拼接。
 *
 * 允许为空：本迁移之前的历史记录没有原名，展示时回退到存储键名。
 * 不做回填——键名里的中文已经丢失，无法还原，猜出来的名字比空值更误导。
 */
export class OssOriginalName1791190000000 implements MigrationInterface {
    name = "OssOriginalName1791190000000";

    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, TABLE, new TableColumn({ name: COLUMN, type: "varchar", length: "255", isNullable: true }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, TABLE, COLUMN);
    }
}
