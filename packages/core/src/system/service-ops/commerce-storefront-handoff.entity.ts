import { Column, Entity, Index, PrimaryColumn } from "typeorm";

export type StorefrontHandoffPlan = {
    action: "move" | "restore";
    zoneKey: string;
    origin: string;
    path: string;
    restoreOperationId?: string;
};

export type StorefrontHandoffDestination = {
    origin: string;
    prefix: string;
    version: number;
    identity?: { appKey: string; applicationKey: string; realmKey: string; binding: string };
};

export type StorefrontHandoffBinding = {
    entryId: number;
    scope: string;
    configurationRevision: number;
    pathPattern: string;
    portalVisibility: "primary" | "mapped-only";
    zoneContract: string;
    targetId: number;
    targetRevision: number;
    targetBaseUrl: string;
    domains: { host: string; version: number }[];
    destinations: StorefrontHandoffDestination[];
};

@Entity("op_sys_commerce_storefront_handoff")
@Index("idx_commerce_handoff_entry_revision", ["entryId", "routeRevision"])
export class CommerceStorefrontHandoffReceipt {
    @PrimaryColumn({ name: "operation_id", type: "varchar", length: 36 })
    operationId: string;

    @Column({ type: "simple-json" })
    plan: StorefrontHandoffPlan;

    @Column({ name: "core_fingerprint", type: "varchar", length: 64 })
    coreFingerprint: string;

    @Column({ type: "varchar", length: 16 })
    status: "committed" | "cancelled";

    @Column({ name: "entry_id", type: "int", nullable: true })
    entryId: number | null;

    @Column({ name: "route_revision", type: "int", nullable: true })
    routeRevision: number | null;

    @Column({ type: "simple-json", nullable: true })
    binding: StorefrontHandoffBinding | null;

    @Column({ type: "varchar", length: 100 })
    actor: string;

    @Column({ name: "recorded_at", type: "varchar", length: 24 })
    recordedAt: string;
}
