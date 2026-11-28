import { Column, Entity, PrimaryColumn } from "typeorm";

@Entity("op_secret_environment")
export class SecretEnvironmentEntity {
    @PrimaryColumn({ type: "varchar", length: 64 })
    name: string;

    @Column({ type: "varchar", length: 80, nullable: true })
    label: string | null;
}
