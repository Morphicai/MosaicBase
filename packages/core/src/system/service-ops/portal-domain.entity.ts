import { Column, Entity, PrimaryColumn } from "typeorm";
import type { PortalDomainConfiguration, PortalMappingInput } from "./portal-domain-routing";

@Entity("op_sys_portal_domain_revision")
export class PortalDomainRevision {
    @PrimaryColumn({ type: "varchar", length: 260 })
    host: string;

    @PrimaryColumn({ type: "int" })
    version: number;

    @Column({ type: "simple-json" })
    configuration: PortalDomainConfiguration;

    @Column({ type: "varchar", length: 100 })
    actor: string;

    @Column({ type: "varchar", length: 24 })
    action: "publish" | "approve" | "disable" | "rollback" | "register-identity" | "withdraw-identity";

    @Column({ type: "varchar", length: 24, name: "recorded_at" })
    recordedAt: string;
}

@Entity("op_sys_portal_domain_request")
export class PortalDomainRequest {
    @PrimaryColumn({ type: "varchar", length: 36 })
    id: string;

    @Column({ type: "varchar", length: 260 })
    origin: string;

    @Column({ type: "int", name: "base_version" })
    baseVersion: number;

    @Column({ type: "simple-json" })
    mapping: PortalMappingInput;

    @Column({ type: "int", name: "requester_id" })
    requesterId: number;

    @Column({ type: "varchar", length: 50 })
    requester: string;

    @Column({ type: "varchar", length: 64 })
    contract: string;

    @Column({ type: "varchar", length: 24, name: "recorded_at" })
    recordedAt: string;

    @Column({ type: "int", name: "published_version", nullable: true })
    publishedVersion: number | null;
}
