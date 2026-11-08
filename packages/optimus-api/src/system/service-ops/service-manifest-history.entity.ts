import { Column, Entity, Index, PrimaryGeneratedColumn, CreateDateColumn } from "typeorm";

/**
 * 服务 manifest 的修订历史。
 *
 * ## 为什么要留历史
 *
 * manifest 变更是**分档**的:改菜单标题直接生效,新增资源生效但产生「谁该获得它」
 * 的待决,改 `pathPattern` / `permCode` 必须裁决。管理员批准或驳回的对象就是
 * 某一次具体修订——没有历史,「他上周声明的是什么」查不到,裁决也无从复核。
 *
 * ## 为什么没有 UNIQUE(serviceKey, fingerprint)
 *
 * 幂等(同内容重复拉取不产生新记录)由**应用层**比对目录行的 `manifestFingerprint`
 * 完成。唯一索引看似能在 DB 层保证同一件事,但它会把 A→B→A 的回滚静默吞掉——
 * 而回滚是一次真实变更,恰恰是最该留痕的那种。
 */
@Entity("op_sys_service_manifest_history")
@Index("idx_service_created", ["serviceKey", "createdAt"])
export class ServiceManifestHistoryEntity {
    @PrimaryGeneratedColumn({ type: "bigint" })
    id: string;

    /** 指向 `op_sys_service_registry.key`。不建外键——目录行被下线后历史仍该可查 */
    @Column({ name: "service_key", length: 50 })
    serviceKey: string;

    @Column({ name: "fingerprint", length: 64 })
    fingerprint: string;

    @Column({ name: "manifest_version", type: "int", nullable: true })
    manifestVersion: number | null;

    /**
     * 子应用自报的修订号,**仅作参考,不参与判等**。
     * 验证依据不能交给被验证方:改了内容不改号是完全可能的,平台唯一能自己
     * 确认的是内容指纹。这一列的用处是排障时对照子应用的发版记录。
     */
    @Column({ name: "revision", length: 64, nullable: true })
    revision: string | null;

    @Column({ name: "manifest", type: "simple-json", nullable: true })
    manifest: Record<string, unknown> | null;

    @Column({ name: "source", length: 500, nullable: true })
    source: string | null;

    /** 是否生效。false = 被拒或待裁决,**此时线上仍是上一个生效版本** */
    @Column({ name: "applied", type: "boolean", default: false })
    applied: boolean;

    @Column({ name: "reject_reason", length: 500, nullable: true })
    rejectReason: string | null;

    /**
     * 被忽略的平台裁决字段及原因,形如
     * `[{ field: "trustLevel", reason: "自称信任级别等于自己发信任凭证" }]`。
     *
     * **拉取模式没有回给子应用的响应通道**,所以「我声明了却没生效」这件事
     * 只能在这里让管理员看到——不展示的话子应用作者会一直以为自己配生效了。
     */
    @Column({ name: "ignored_fields", type: "simple-json", nullable: true })
    ignoredFields: Array<{ field: string; reason: string }> | null;

    @CreateDateColumn({ name: "created_at" })
    createdAt: Date;
}
