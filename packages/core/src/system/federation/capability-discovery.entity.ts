import { ConflictException } from "@nestjs/common";
import { Column, Entity, EntityManager, Index, PrimaryColumn } from "typeorm";

@Entity("op_sys_mf_discovery")
export class MfNamespace {
    @PrimaryColumn({ name: "service_id", type: "int" })
    serviceId: number;

    @Index({ unique: true })
    @Column({ name: "publisher_key", length: 50 })
    publisherKey: string;

    @Column({ name: "checked_at", type: "datetime", nullable: true })
    checkedAt: Date | null;

    @Column({ length: 500, nullable: true })
    error: string | null;
}

export async function reserveMfNamespace(tx: EntityManager, serviceId: number, publisherKey: string): Promise<MfNamespace> {
    const namespaces = tx.getRepository(MfNamespace);
    const current = await namespaces.findOne(serviceId);
    const owner = await namespaces.findOne({ publisherKey });
    if ((current && current.publisherKey !== publisherKey) || (owner && owner.serviceId !== serviceId))
        throw new ConflictException("MF_NAMESPACE_CONFLICT");
    if (current) return current;
    try { await namespaces.insert({ serviceId, publisherKey }); }
    catch (error) {
        if (["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(error?.driverError?.code))
            throw new ConflictException("MF_NAMESPACE_CONFLICT");
        throw error;
    }
    return namespaces.create({ serviceId, publisherKey });
}
