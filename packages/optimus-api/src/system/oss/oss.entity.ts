import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import { Exclude } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsIn, IsString, MaxLength } from "class-validator";

import { FILE_STORAGE_PROVIDERS, FileStorageProvider } from "./interfaces/config.interface";
export type StorageProvider = FileStorageProvider;

@Entity("op_sys_oss")
@Index("idx_oss_storage_status", ["storageId", "status"])
@Index("idx_oss_owner", ["ownerKind", "ownerRealm", "userId"])
export class OssEntity {
    @Column({ type: "varchar", length: 36, nullable: true, name: "storage_id" })
    storageId: string | null;

    @Column({ type: "varchar", length: 16, default: "unbound" })
    status: "unbound" | "pending" | "ready" | "deleting";

    @Column({ type: "varchar", length: 16, nullable: true, name: "owner_kind" })
    ownerKind: "admin" | "client" | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "owner_realm" })
    ownerRealm: string | null;
    @ApiProperty({ description: "id" })
    @PrimaryGeneratedColumn({ type: "bigint" })
    public id: number;

    @ApiProperty({ description: "上传用户id" })
    @Column({ type: "varchar", length: 36, name: "user_id", comment: "上传用户id" })
    public userId: string;

    @ApiProperty({ enum: ["public", "private"], description: "文件可见性" })
    @Column({ type: "varchar", length: 10, name: "access_type", default: "private" })
    public accessType: "public" | "private";

    @ApiProperty({ description: "上传用户帐号" })
    @Column({ type: "varchar", name: "user_account", length: 32, comment: "上传用户帐号" })
    public userAccount: string;

    @ApiProperty({ description: "文件 url" })
    @Column({ type: "varchar", comment: "文件 url" })
    public url: string;

    @ApiProperty({ description: "文件hash key" })
    @Column({ type: "varchar", comment: "文件hash key" })
    public ossKey: string;

    @ApiPropertyOptional({ description: "上传时的原始文件名（UTF-8）；存储键名只含安全字符，展示与搜索用这个" })
    @Column({ type: "varchar", name: "original_name", length: 255, nullable: true, comment: "上传时的原始文件名" })
    public originalName: string | null;

    @ApiProperty({ description: "文件缩略图 url" })
    @Column({ type: "varchar", comment: "文件缩略图 url" })
    public thumbnail_url: string;

    @ApiProperty({ description: "文件size" })
    @Column({ type: "int", comment: "文件size" })
    public size: number;

    @ApiProperty({ description: "文件mimetype类型" })
    @Column({ type: "varchar", length: 20, comment: "文件mimetype类型" })
    public type: string;

    @ApiProperty({ description: "业务描述字段，可以字符串，也可以是 JSON 字符串" })
    @Column({ type: "varchar", length: 200, comment: "业务描述字段，可以字符串，也可以是 JSON 字符串" })
    public business: string;

    @Exclude({ toPlainOnly: true }) // 输出屏蔽
    @Column({ type: "varchar", length: 200, comment: "文件存放位置" })
    public location: string;

    @ApiProperty({
        description: "存储提供商类型",
        enum: [...FILE_STORAGE_PROVIDERS],
        default: "local",
    })
    @Column({
        type: "varchar",
        name: "storage_provider",
        length: 20,
        default: "local",
        comment: "存储提供商快照；不作为文件路由依据",
    })
    @IsIn([...FILE_STORAGE_PROVIDERS])
    public storageProvider: StorageProvider;

    @ApiProperty({ description: "存储文件键名" })
    @Column({
        type: "varchar",
        name: "file_key",
        length: 255,
        default: "",
        comment: "存储文件键名",
    })
    @IsString()
    @MaxLength(255)
    public fileKey: string;

    @ApiPropertyOptional({ description: "CDN加速地址" })
    @Column({
        type: "varchar",
        name: "cdn_url",
        length: 500,
        nullable: true,
        comment: "CDN加速地址",
    })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    public cdnUrl?: string;

    @ApiProperty({ description: "上传时间" })
    @CreateDateColumn({ type: "datetime", name: "create_date", comment: "创建时间" })
    createDate: Date;
}
