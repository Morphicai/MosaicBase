import { Column, Entity, PrimaryColumn } from "typeorm";

/** Internal revision metadata; an empty state row is not a public namespace. */
@Entity("op_i18n_namespace_state")
export class I18nNamespaceState {
    @PrimaryColumn({ type: "varchar", length: 64 }) namespace: string;
    @Column({ type: "int", name: "content_revision", default: 0 }) contentRevision: number;
}
