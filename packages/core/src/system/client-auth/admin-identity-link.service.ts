import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import { AdminAuthIdentityEntity, AdminAuthIdentityStatus } from "./entities/admin-auth-identity.entity";
import { AuthApplicationEntity } from "./entities/auth-application.entity";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { authApplicationKeyScalar } from "./auth-application-domain";
import { UserDeleted, UserEntity } from "../user/user.entity";
import { UserStatus } from "../../shared/enums/user.enum";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { RegisterAdminIdentityDto } from "./dto/auth-control.dto";
import { emitAdminSourceChanged } from "../auth/auth-events";

export interface AdminIdentityView {
    adminIdentityId: string;
    userId: string;
    connectionId: string;
    connectionKey: string;
    driverKey: string;
    issuer: string;
    subject: string;
    status: AdminAuthIdentityStatus;
    verifiedAt: Date | null;
    lastAuthenticatedAt: Date | null;
    createdAt: Date;
}

/**
 * 管理员身份链接管理(预绑定控制面):超管为管理员账号登记 issuer+subject,
 * 首次 SSO 登录命中即确认绑定(见 AdminSsoCompletionService)。与 C 端身份目录
 * 完全独立:这里只做显式登记/解除与审计,不做归属推断或自动合并。
 */
@Injectable()
export class AdminIdentityLinkService {
    constructor(
        @InjectRepository(AdminAuthIdentityEntity) private readonly adminIdentities: Repository<AdminAuthIdentityEntity>,
        @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
        @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>,
        private readonly operationLogs: OperationLogService,
    ) {}

    async register(dto: RegisterAdminIdentityDto, actorId?: string): Promise<AdminIdentityView> {
        // isDeleted/is_deleted 列标记 select:false,必须显式选中,否则守卫永远读到 undefined。
        const user = await this.users.findOne({ where: { id: dto.userId }, select: ["id", "status", "isDeleted"] });
        if (!user || user.isDeleted !== UserDeleted.NO || user.status !== UserStatus.NORMAL) {
            throw new BadRequestException("目标账号不存在或不可用，无法预绑定 / The target account is missing or unavailable for pre-binding");
        }
        const connection = await this.connections.findOne({ where: { connectionKey: dto.connectionKey } });
        if (!connection || connection.archivedAt) {
            throw new NotFoundException("Connection 不存在或已归档 / The auth connection does not exist or is archived");
        }
        // D9：方式不持标量归属——预绑定只允许落在已发布到「管理完成泳道」应用入口的方式上。
        // D11(review H2 裁定)：按能力引用(completionPolicyRef=admin-prebind)判定,不按
        // admin-app 字面归属——第三应用引用 admin-prebind 泳道时同样可登记(spec 场景 3),
        // 否则「零代码新增应用」在该泳道上跑不通。发布记录存在即归属证明;停用绑定同样算数,
        // 登记可先于一键启用。
        const publishedToAdmin = await this.isPublishedToPrebindLane(String(connection.connectionId));
        if (!publishedToAdmin) {
            throw new BadRequestException("只能为已发布到管理端应用(管理完成泳道)的方式登记管理员身份 / Admin identities can only be registered on methods published to the admin completion lane");
        }
        const issuer = dto.issuer.trim();
        const subject = dto.subject.trim();
        const existing = await this.adminIdentities.findOne({ where: { connectionId: connection.connectionId, issuer, subject } });
        let row: AdminAuthIdentityEntity;
        if (existing && existing.status !== AdminAuthIdentityStatus.REVOKED) {
            throw new ConflictException("该身份源标识已绑定管理员账号 / This provider identity is already linked to an administrator account");
        }
        if (existing) {
            // 解除过的登记保留审计痕迹;同一标识重新登记时复用原行,改指向新的管理员。
            row = await this.adminIdentities.save(Object.assign(existing, {
                userId: dto.userId, status: AdminAuthIdentityStatus.PENDING,
                verifiedAt: null, lastAuthenticatedAt: null, createdBy: actorId ?? null,
            }));
            await this.operationLogs.createLog({
                module: "auth-control", action: "admin_identity_rebound",
                description: `重新预绑定管理员身份源标识 (${connection.connectionKey})`,
                userId: dto.userId,
                beforeData: { adminIdentityId: String(existing.adminIdentityId), previousUserId: String(existing.userId), status: AdminAuthIdentityStatus.REVOKED },
                afterData: { issuer, subject, connectionKey: connection.connectionKey, actorId: actorId ?? null },
            });
        } else {
            row = await this.adminIdentities.save(this.adminIdentities.create({
                userId: dto.userId, connectionId: connection.connectionId,
                issuer, subject, status: AdminAuthIdentityStatus.PENDING,
                createdBy: actorId ?? null,
            }));
            await this.operationLogs.createLog({
                module: "auth-control", action: "admin_identity_prebound",
                description: `预绑定管理员身份源标识 (${connection.connectionKey})`,
                userId: dto.userId,
                afterData: { adminIdentityId: String(row.adminIdentityId), issuer, subject, connectionKey: connection.connectionKey, actorId: actorId ?? null },
            });
        }
        return this.view(row, connection);
    }

    async listByUser(userId: string): Promise<AdminIdentityView[]> {
        const rows = await this.adminIdentities.find({ where: { userId: String(userId) } });
        if (!rows.length) return [];
        const connectionRows = await this.connections.find({ where: { connectionId: In(rows.map((row) => row.connectionId)) } });
        const byId = new Map(connectionRows.map((connection) => [connection.connectionId, connection]));
        return rows.map((row) => this.view(row, byId.get(row.connectionId)));
    }

    async revoke(adminIdentityId: string, actorId?: string): Promise<AdminIdentityView> {
        let row = await this.adminIdentities.findOne({ where: { adminIdentityId: String(adminIdentityId) } });
        if (!row) throw new NotFoundException("管理员身份链接不存在 / The admin identity link does not exist");
        if (row.status !== AdminAuthIdentityStatus.REVOKED) {
            const before = row.status;
            row.status = AdminAuthIdentityStatus.REVOKED;
            row = await this.adminIdentities.save(row);
            emitAdminSourceChanged({ connectionId: String(row.connectionId), adminIdentityId: String(row.adminIdentityId) });
            await this.operationLogs.createLog({
                module: "auth-control", action: "admin_identity_revoked",
                description: "解除管理员身份源链接",
                userId: String(row.userId),
                beforeData: { adminIdentityId: String(row.adminIdentityId), status: before },
                afterData: { status: AdminAuthIdentityStatus.REVOKED, actorId: actorId ?? null },
            });
        }
        const connection = await this.connections.findOne({ where: { connectionId: row.connectionId } });
        return this.view(row, connection ?? undefined);
    }

    /** 方式是否已发布到 admin-prebind 完成泳道的应用入口（发布记录存在即归属证明，含停用绑定）。 */
    /** D11 能力泳道判定:方式是否已发布到管理完成泳道(admin-prebind)。邀请服务复用。 */
    async isPublishedToPrebindLane(connectionId: string): Promise<boolean> {
        const bindings = await this.connections.manager.getRepository(AuthRealmConnectionEntity).find({ where: { connectionId: connectionId as never } });
        if (!bindings.length) return false;
        const realms = await this.connections.manager.getRepository(AuthRealmEntity).find({ where: { realmId: In(bindings.map((binding) => binding.realmId)) as never } });
        if (!realms.length) return false;
        const applications = await this.connections.manager.getRepository(AuthApplicationEntity).find({
            where: { applicationKey: In(realms.map((realm) => authApplicationKeyScalar(realm))) as never, enabled: true },
        });
        return applications.some((application) => application.completionPolicyRef === "admin-prebind");
    }

    private view(row: AdminAuthIdentityEntity, connection?: AuthConnectionEntity): AdminIdentityView {
        return {
            adminIdentityId: String(row.adminIdentityId),
            userId: String(row.userId),
            connectionId: String(row.connectionId),
            connectionKey: connection?.connectionKey ?? "",
            driverKey: connection?.driverKey ?? "",
            issuer: row.issuer,
            subject: row.subject,
            status: row.status,
            verifiedAt: row.verifiedAt,
            lastAuthenticatedAt: row.lastAuthenticatedAt,
            createdAt: row.createdAt,
        };
    }
}
