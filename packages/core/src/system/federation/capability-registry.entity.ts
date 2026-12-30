import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import type { PackageDeclaration, Target } from "./capability-registry.contract";

@Entity("op_sys_mf_producer")
export class MfProducer {
    @PrimaryColumn({ type: "varchar", length: 100 }) key: string;
    @Column({ type: "varchar", length: 80 }) owner: string;
    @Column({ type: "boolean" }) official: boolean;
}

@Entity("op_sys_mf_release")
export class MfRelease {
    @PrimaryColumn({ type: "varchar", length: 100 }) producer: string;
    @PrimaryColumn({ type: "varchar", length: 100 }) version: string;
    @Column({ type: "varchar", length: 64 }) fingerprint: string;
    @Column({ type: "simple-json" }) declaration: PackageDeclaration;
    @Column({ type: "boolean", default: false }) published: boolean;
}

@Entity("op_sys_mf_head")
export class MfHead {
    @PrimaryColumn({ type: "int" }) id: number;
    @Column({ type: "int" }) revision: number;
}

@Entity("op_sys_mf_snapshot")
export class MfSnapshot {
    @PrimaryColumn({ type: "int" }) revision: number;
    @Column({ type: "simple-json" }) selected: Record<string, string>;
    @Column({ type: "simple-json" }) event: {
        actor: string;
        producer: string;
        from: string | null;
        to: string | null;
        at: string;
        /** Immutable legacy view for consumers which have not opted into the current official generation. */
        legacyRevision?: number;
    };
}

@Entity("op_sys_mf_published_asset")
export class MfPublishedAsset {
    @PrimaryColumn({ type: "varchar", length: 8 }) target: Target;
    @PrimaryColumn({ type: "varchar", length: 64 }) digest: string;
    @Column({ type: "varchar", length: 100 }) producer: string;
    @Column({ type: "simple-json" }) capabilities: string[];
}

@Entity("op_sys_mf_identity")
@Index("uq_mf_credential", ["hash"], { unique: true })
export class MfIdentity {
    @PrimaryColumn({ type: "int" }) serviceId: number;
    @Column({ type: "varchar", length: 64, nullable: true, select: false }) hash: string | null;
    @Column({ type: "simple-json" }) nodeCapabilities: string[];
}

export const MF_ENTITIES = [MfProducer, MfRelease, MfHead, MfSnapshot, MfPublishedAsset, MfIdentity];
