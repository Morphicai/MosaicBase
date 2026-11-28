import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import type { TranslationValue } from "../i18n-import";
import type { ExtensionValues } from "../../content-engine/system-content-models";

/**
 * 多语言键值。translations 里出现什么 locale 就支持什么 locale——
 * 刻意不建语言注册表,加语言就是 json 里多一个键。
 * namespace没有独立业务注册表:建第一个key才在公开/管理列表出现；内部namespace_state只协调修订，空状态不创建业务命名空间。
 */
@Entity("op_sys_i18n_entry")
@Index(["namespace", "key"], { unique: true })
export class I18nEntryEntity {
    extensions?: ExtensionValues;

    @Column({ type: "int", name: "row_revision", default: 1 }) rowRevision: number;
    @PrimaryGeneratedColumn({ type: "bigint" })
    id: string;

    @Index()
    @Column({ length: 64 })
    namespace: string;

    @Column({ length: 128 })
    key: string;

    /** { "zh-CN": "...", "en-US": "..." }。zh-CN 是回退源语言 */
    @Column({ type: "simple-json" })
    translations: Record<string, TranslationValue>;

    /** 给译者(或翻译模型)的上下文备注 */
    @Column({ length: 255, nullable: true })
    remark: string | null;

    @CreateDateColumn({ name: "create_date", type: "datetime" })
    createDate: Date;

    @UpdateDateColumn({ name: "update_date", type: "datetime" })
    updateDate: Date;
}
