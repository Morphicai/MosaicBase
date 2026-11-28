import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

@Entity("op_sys_form_schema")
export class FormSchemaEntity {
    @PrimaryGeneratedColumn({ type: "bigint" })
    id: string;

    @Column({ length: 100 })
    name: string;

    @Column({ length: 64, unique: true })
    slug: string;

    @Column({ name: "schema_json", type: "simple-json" })
    schemaJson: Record<string, unknown>;

    @Column({ type: "boolean", default: false })
    enabled: boolean;

    @Column({ name: "schema_version", type: "int", default: 1 })
    schemaVersion: number;

    @CreateDateColumn({ name: "create_date", type: "datetime" })
    createDate: Date;

    @UpdateDateColumn({ name: "update_date", type: "datetime" })
    updateDate: Date;
}
