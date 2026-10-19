import { Column, Entity, PrimaryColumn, UpdateDateColumn } from "typeorm";
import type { SiteConfig } from "@mosaic-base/site-contract";
@Entity("op_sys_site")
export class SiteEntity {
    @Column({ type: "int", name: "row_revision", default: 1 }) rowRevision: number;
    @PrimaryColumn({ type: "varchar", length: 20 }) key: string;
    @Column({ type: "simple-json" }) config: SiteConfig;
    @Column({ type: "varchar", length: 36, name: "updated_by" }) updatedBy: string;
    @UpdateDateColumn({ type: "datetime", name: "updated_at" }) updatedAt: Date;
}
