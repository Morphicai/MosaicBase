import { Column, Entity, PrimaryColumn } from "typeorm";

export type FederationTarget = "browser" | "node";
export interface FederationModuleInput {
    name: string;
    target: FederationTarget;
    entry: string;
    expose: string;
    enabled: boolean;
}
export interface ApplicationSelection {
    shell: string;
    bindings: Record<string, string>;
}
export interface FederationApplicationInput {
    name: string;
    enabled: boolean;
    ownerServiceKey: string | null;
    browser: ApplicationSelection;
    node: ApplicationSelection | null;
}
@Entity("op_sys_federation_module")
export class FederationModuleEntity implements FederationModuleInput {
    @Column({ type: "int", name: "row_revision", default: 1 }) rowRevision: number;
    @PrimaryColumn({ type: "varchar", length: 50 }) key: string;
    @Column({ type: "varchar", length: 100 }) name: string;
    @Column({ type: "varchar", length: 10 }) target: FederationTarget;
    @Column({ type: "varchar", length: 2000 }) entry: string;
    @Column({ type: "varchar", length: 150 }) expose: string;
    @Column({ type: "boolean", default: true }) enabled: boolean;
}
@Entity("op_sys_federation_application")
export class FederationApplicationEntity {
    /** Explicit additional entry relations, never part of the runtime bootstrap. */
    @Column({ type: "simple-json", name: "entry_service_keys", nullable: true }) entryServiceKeys: string[] | null;
    @Column({ type: "int", name: "row_revision", default: 1 }) rowRevision: number;
    @PrimaryColumn({ type: "varchar", length: 50 }) appId: string;
    @Column({ type: "simple-json" }) config: FederationApplicationInput;
}

/** Retain only the last control revision after deletion, so key reuse cannot
 * make a stale editor's revision valid for a different resource incarnation. */
@Entity("op_sys_federation_revision")
export class FederationRevisionState {
    @PrimaryColumn({ type: "varchar", length: 12 }) kind: "module" | "application";
    @PrimaryColumn({ type: "varchar", length: 50 }) key: string;
    @Column({ type: "int", name: "last_revision" }) lastRevision: number;
}
