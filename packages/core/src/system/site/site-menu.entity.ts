import { Column, Entity, PrimaryColumn } from "typeorm";
import type { SiteMenuItem } from "@mosaic-base/site-contract";

@Entity("op_sys_site_menu")
export class SiteMenuEntity {
    @PrimaryColumn({ type: "int" }) id: number;
    @Column({ type: "int" }) revision: number;
    @Column({ type: "simple-json" }) items: SiteMenuItem[];
}
