import { databaseTransaction } from "../../shared/database/transaction";
import { Injectable, Inject, ForbiddenException, BadRequestException, UnauthorizedException, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, Like, getManager, getConnection, In } from "typeorm";
import { classToPlain, plainToClass } from "class-transformer";
import { genSalt, hash, compare, genSaltSync, hashSync } from "bcryptjs";
import { JwtService } from "@nestjs/jwt";
import xlsx from "node-xlsx";
import { validateSync } from "class-validator";
import { pick as _pick } from "lodash";
import { randomBytes } from "crypto";

import { RoleService } from "../role/role.service";
import { LoginProtectionService } from "./login-protection.service";
import { AdminSessionService, AdminTokenPayload, ADMIN_TOKEN_TYPE, expectedAdminTokenAudience } from "./admin-session.service";
import { emitAdminCredentialChanged } from "../auth/auth-events";
import { ResultData } from "../../shared/utils/result";
import { AppHttpCode } from "../../shared/enums/code.enum";
import { validPhone, validEmail } from "../../shared/utils/validate";
import { UserType, UserStatus } from "../../shared/enums/user.enum";

import { UserEntity, UserDeleted } from "./user.entity";
import { UserRoleEntity } from "./user-role.entity";
import { RoleEntity } from "../role/entities/role.entity";

import { CreateUserDto } from "./dto/create-user.dto";
import { FindUserListDto } from "./dto/find-user-list.dto";
import { UpdateUserDto } from "./dto/update-user.dto";
import { UpdateOwnProfileDto } from "./dto/update-own-profile.dto";

import { LoginUser } from "./dto/login-user.dto";

@Injectable()
export class UserService {
    constructor(
        @InjectRepository(UserEntity)
        private readonly userRepo: Repository<UserEntity>,
        @InjectRepository(UserRoleEntity)
        private readonly userRoleRepo: Repository<UserRoleEntity>,
        @InjectRepository(RoleEntity)
        private readonly roleRepo: Repository<RoleEntity>,
        @Inject(RoleService)
        private readonly roleService: RoleService,
        private readonly protection: LoginProtectionService,
        private readonly jwtService: JwtService,
        private readonly sessions: AdminSessionService,
    ) {}

    async findOneById(id: string): Promise<UserEntity> {
        let user = await this.userRepo.findOne({ id, isDeleted: UserDeleted.NO });
        user = plainToClass(UserEntity, { ...user }, { enableImplicitConversion: true });
        user.password = "";
        user.salt = "";
        return user;
    }

    findOneByAccount(account: string): Promise<UserEntity> {
        return this.userRepo.findOne({ account });
    }

    /** 创建用户 */
    async create(dto: CreateUserDto): Promise<ResultData> {
        const values = { ..._pick(dto, ["account", "fullName", "phoneNum", "email", "avatar"]) };
        for (const key of Object.keys(values)) if (typeof values[key] === "string") values[key] = values[key].trim();
        // 防止重复创建 start
        if (await this.findOneByAccount(values.account))
            return ResultData.fail(AppHttpCode.USER_CREATE_EXISTING, "帐号已存在，请调整后重新注册！");
        if (values.phoneNum && await this.userRepo.findOne({ phoneNum: values.phoneNum }))
            return ResultData.fail(AppHttpCode.USER_CREATE_EXISTING, "当前手机号已存在，请调整后重新注册");
        if (values.email && await this.userRepo.findOne({ email: values.email }))
            return ResultData.fail(AppHttpCode.USER_CREATE_EXISTING, "当前邮箱已存在，请调整后重新注册");
        // 防止重复创建 end
        const salt = await genSalt();
        const password = await hash(dto.password, salt);
        // 只取白名单字段,**不能展开 dto**。全局 ValidationPipe 没开 `whitelist`,
        // 请求体里多带的键会原样留在 dto 实例上,展开就直接落到实体列。
        // `type` / `status` / `isDeleted` 三列决定账号的权力与可用性,只能由服务端定:
        // `POST /register` 仅允许运营账号管理者；这里仍独立白名单，防止 `type` 注入。
        // type=0 会在权限服务中获得全局权限。
        // 反过来,DTO 新增字段时这里不改就不会入库——那是显性 bug,比静默扩权好。
        const user = plainToClass(
            UserEntity,
            {
                ...values,
                password,
                salt,
                type: UserType.ORDINARY_USER,
                status: UserStatus.NORMAL,
                isDeleted: UserDeleted.NO,
            },
            { ignoreDecorators: true },
        );
        const result = await databaseTransaction(getManager(), async (transactionalEntityManager) => {
            return await transactionalEntityManager.save<UserEntity>(user);
        });
        return ResultData.ok(classToPlain(result));
    }

    /**
     * 根据 USERID 虚拟删除用户
     * @param userId
     * @returns
     */
    async delete(userId: string, actor: UserEntity): Promise<ResultData> {
        const user = await this.userRepo.findOne({ id: userId, isDeleted: UserDeleted.NO });
        if (!user) {
            return ResultData.fail(AppHttpCode.USER_NOT_FOUND, "当前用户已被删除或不存在");
        }
        if (String(userId) === String(actor.id) || Number(user.type) === UserType.SUPER_ADMIN) throw new ForbiddenException("当前账号或超级管理员不能删除");
        await databaseTransaction(getManager(), async manager => {
            await manager.delete(UserRoleEntity, { userId });
            await manager.update(UserEntity, userId, { isDeleted: UserDeleted.YES, deletedDate: new Date(), credentialVersion: () => "credential_version + 1" });
        });
        emitAdminCredentialChanged(userId, "delete");
        return ResultData.ok({});
    }

    /**
     * 根据 User Id 获取角色信息
     * @param userId
     * @returns
     */
    private getRoleByUserId(userId: string) {
        return getConnection()
            .createQueryBuilder("op_sys_role", "role")
            .leftJoinAndSelect("op_sys_user_role", "ur", "role.id = ur.role_id")
            .where("ur.user_id = :userId", { userId })
            .getMany();
    }

    /**
     * 登录
     * account 有可能是 帐号/手机/邮箱
     */
    async login(loginUser: LoginUser, peer = "internal"): Promise<ResultData> {
        const { password, altcha } = loginUser;
        const account = loginUser.account.trim();
        let user = null;
        const blocked = await this.protection.beforeLogin(account, peer, altcha);
        if (blocked) return blocked;

        const findUser = (where = {}) => {
            return this.userRepo
                .createQueryBuilder("user")
                .where({ ...where, isDeleted: UserDeleted.NO })
                .select([
                    "user.id",
                    "user.fullName",
                    "user.account",
                    "user.phoneNum",
                    "user.status",
                    "user.type",
                    "user.email",
                    "user.avatar",
                    "user.lastLoginTime",
                ])
                .addSelect("user.password")
                .addSelect("user.credentialVersion")
                .addSelect("user.mustChangePassword")
                .addSelect("user.temporaryPasswordExpiresAt")
                .getOne();
        };

        if (validPhone(account)) {
            // 手机登录
            user = await findUser({ phoneNum: account });
        } else if (validEmail(account)) {
            // 邮箱
            user = await findUser({ email: account });
        } else {
            // 帐号
            user = await findUser({ account });
        }

        if (!user) {
            return ResultData.fail(AppHttpCode.USER_PASSWORD_INVALID, "帐号或密码错误", { protection: await this.protection.failed(account) });
        }
        const checkPassword = await compare(password, user.password);
        delete user.password;
        if (!checkPassword) {
            return ResultData.fail(AppHttpCode.USER_PASSWORD_INVALID, "帐号或密码错误", { protection: await this.protection.failed(account) });
        }
        if (user.status === 0) {
            return ResultData.fail(AppHttpCode.USER_ACCOUNT_FORBIDDEN, "您已被禁用，如需正常使用请联系管理员");
        }

        if (user.mustChangePassword && (!user.temporaryPasswordExpiresAt || user.temporaryPasswordExpiresAt <= Date.now())) {
            return ResultData.fail(AppHttpCode.USER_PASSWORD_INVALID, "Recovery credential expired", { protection: await this.protection.failed(account) });
        }
        await this.protection.succeeded(account);
        const data = await this.sessions.create(String(user.id), user.credentialVersion,
            user.mustChangePassword ? "password-change" : "normal", user.mustChangePassword ? user.temporaryPasswordExpiresAt : undefined);
        // 获取角色 IDS
        const roleIds = data.session.purpose === "normal" ? await this.roleService.findRoleIdsByUserId(user.id) : [];

        await this.userRepo.update(user.id, {
            lastLoginTime: new Date(),
        });

        const { credentialVersion: _credentialVersion, mustChangePassword: _mustChangePassword, temporaryPasswordExpiresAt: _deadline, ...safeUser } = user;
        return ResultData.ok({
            accessToken: data.accessToken,
            session: data.session,
            ...(data.session.purpose === "normal" ? { user: Object.assign({ roleIds }, safeUser) } : {}),
        });
    }

    async updateToken(payload: AdminTokenPayload): Promise<ResultData> {
        if (!await this.isCurrentCredential(payload)) throw new UnauthorizedException();
        return ResultData.ok(await this.sessions.renew(payload));
    }

    async sessionStatus(payload: AdminTokenPayload): Promise<ResultData> {
        const record = await this.sessions.read(payload);
        if (!record) throw new UnauthorizedException();
        return ResultData.ok({ purpose: record.purpose, expiresAt: record.expiresAt });
    }

    async logout(payload: AdminTokenPayload): Promise<ResultData> {
        if (payload.mosaicEmbed || !payload.sid) throw new UnauthorizedException();
        await this.sessions.revoke(payload.sid);
        return ResultData.ok({ revoked: true });
    }

    async logoutAll(payload: AdminTokenPayload): Promise<ResultData> {
        if (payload.mosaicEmbed || !await this.isCurrentCredential(payload)) throw new UnauthorizedException();
        const updated = await this.userRepo.createQueryBuilder().update(UserEntity)
            .set({ credentialVersion: () => "credential_version + 1" })
            .where("id = :id AND credential_version = :version AND status = 1 AND is_deleted = 1", { id: payload.id, version: payload.credentialVersion }).execute();
        if (!updated.affected) throw new UnauthorizedException();
        emitAdminCredentialChanged(payload.id, "logout-all");
        return ResultData.ok({ revoked: true });
    }

    /**
     * 批量导入用户
     */
    async importUsers(file: Express.Multer.File): Promise<ResultData> {
        const types = new Set(["application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
        if (!file || !types.has(file.mimetype) || !Buffer.isBuffer(file.buffer))
            return ResultData.fail(AppHttpCode.FILE_TYPE_ERROR, "请选择XLS或XLSX文件");
        if (file.size > 5 * 1024 * 1024 || file.buffer.length > 5 * 1024 * 1024)
            return ResultData.fail(AppHttpCode.FILE_SIZE_EXCEED_LIMIT, "文件不能超过5MiB");
        const validHeader = file.mimetype === "application/vnd.ms-excel"
            ? file.buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
            : file.buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
        if (!validHeader) return ResultData.fail(AppHttpCode.FILE_TYPE_ERROR, "文件头与表格类型不匹配");
        let rows: any[][];
        try {
            const sheets = xlsx.parse(file.buffer);
            rows = (sheets[0]?.data || []).slice(1).filter(row => Array.isArray(row) && row.some(cell => cell !== null && cell !== undefined && String(cell).trim() !== ""));
        } catch {
            return ResultData.fail(AppHttpCode.PARAM_INVALID, "无法读取表格，请检查文件格式");
        }
        if (!rows.length) return ResultData.fail(AppHttpCode.DATA_IS_EMPTY, "表格没有账号数据");
        if (rows.length > 100) return ResultData.fail(AppHttpCode.PARAM_INVALID, "每次最多导入100个账号");
        const userArr = [];
        const accountMap = new Map();
        const phoneMap = new Map();
        const emailMap = new Map();
        const cellText = (cell: unknown): string => typeof cell === "string" ? cell.trim() :
            typeof cell === "number" && Number.isSafeInteger(cell) ? String(cell) : cell == null ? "" : "\0";
        for (let i = 0; i < rows.length; i++) {
            const [account, phone, email, avatar] = rows[i].slice(0, 4).map(cellText);
            const values = { account: account || "", phoneNum: phone || "", email: email || "", avatar: avatar || "", password: randomBytes(24).toString("base64url") };
            const dto = plainToClass(CreateUserDto, values);
            if (Object.values(values).some(value => value.includes("\0")) || validateSync(dto).length)
                return ResultData.fail(AppHttpCode.PARAM_INVALID, `第${i + 2}行账号或联系字段不合法`);
            userArr.push(values);
            if (account && !accountMap.has(account)) {
                accountMap.set(account, []);
            } else if (account) {
                // 有重复的
                accountMap.get(account).push(i + 1);
            } else {
                return ResultData.fail(AppHttpCode.DATA_IS_EMPTY, "上传文件帐号有空数据，请检查后再导入");
            }
            if (!phoneMap.has(phone)) {
                phoneMap.set(phone, []);
            } else if (phone) {
                phoneMap.get(phone).push(i + 1);
            }
            if (email && !emailMap.has(email)) {
                emailMap.set(email, []);
            } else if (email) {
                emailMap.get(email).push(i + 1);
            }
        }
        const accountErrArr = [];
        for (const [key, val] of accountMap) {
            if (val.length > 0) {
                accountErrArr.push({ key, val });
            }
        }
        const phoneErrArr = [];
        for (const [key, val] of phoneMap) {
            if (val.length > 0) {
                phoneErrArr.push({ key, val });
            }
        }
        const emailErrArr = [];
        for (const [key, val] of emailMap) {
            if (val.length > 0) {
                emailErrArr.push({ key, val });
            }
        }
        if (accountErrArr.length > 0 || phoneErrArr.length > 0 || emailErrArr.length > 0) {
            return ResultData.fail(
                AppHttpCode.PARAM_INVALID,
                "导入 excel 内部有数据重复或数据有误，请修改调整后上传导入",
                {
                    account: accountErrArr,
                    phone: phoneErrArr,
                    email: emailErrArr,
                },
            );
        }
        // 若 excel 内部无重复，则需要判断 excel 中数据 是否与 数据库的数据重复
        const existingAccount = await this.userRepo.find({
            select: ["account"],
            where: { account: In(userArr.map((v) => v.account)) },
        });
        if (existingAccount.length > 0) {
            existingAccount.forEach((v) => {
                // userArr 中的数据 下标 换算成 excel 中的 行号 + 2
                accountErrArr.push({
                    key: v.account,
                    val: [userArr.findIndex((m) => m.account === v.account) + 2],
                });
            });
        }
        // 手机号、邮箱非必填，所以查询存在重复的 过滤掉 空数据
        const existingPhone = await this.userRepo.find({
            select: ["phoneNum"],
            where: {
                phoneNum: In(userArr.map((v) => v.phoneNum).filter((v) => !!v)),
            },
        });
        if (existingPhone.length > 0) {
            existingPhone.forEach((v) => {
                // userArr 中的数据 下标 换算成 excel 中的 行号 + 2
                phoneErrArr.push({
                    key: v.phoneNum,
                    val: [userArr.findIndex((m) => m.phoneNum === v.phoneNum) + 2],
                });
            });
        }
        const existingEmail = await this.userRepo.find({
            select: ["email"],
            where: {
                email: In(userArr.map((v) => v.email).filter((v) => !!v)),
            },
        });
        if (existingEmail.length > 0) {
            existingEmail.forEach((v) => {
                // userArr 中的数据 下标 换算成 excel 中的 行号 + 2
                emailErrArr.push({
                    key: v.email,
                    val: [userArr.findIndex((m) => m.email === v.email) + 2],
                });
            });
        }
        if (accountErrArr.length > 0 || phoneErrArr.length > 0 || emailErrArr.length > 0) {
            return ResultData.fail(AppHttpCode.PARAM_INVALID, "导入 excel 系统中已有重复项，请修改调整后上传导入", {
                account: accountErrArr,
                phone: phoneErrArr,
                email: emailErrArr,
            });
        }
        // excel 与数据库无重复，准备入库
        userArr.forEach((v) => {
            const salt = genSaltSync();
            const encryptPw = hashSync(v.password, salt);
            v["password"] = encryptPw;
            v["salt"] = salt;
        });
        const result = await databaseTransaction(this.userRepo.manager, async (transactionalEntityManager) => {
            return await transactionalEntityManager.save<UserEntity>(
                plainToClass(UserEntity, userArr, {
                    ignoreDecorators: true,
                }),
            );
        });
        return ResultData.ok(classToPlain(result));
    }

    /** 更新用户信息 */
    async update(dto: UpdateUserDto, actor: UserEntity): Promise<ResultData> {
        const existing = await this.findOneById(dto.id);
        if (!existing?.id) return ResultData.fail(AppHttpCode.USER_NOT_FOUND, "当前用户不存在或已删除");
        if (Number(existing.type) === UserType.SUPER_ADMIN && Number(actor.type) !== UserType.SUPER_ADMIN) throw new ForbiddenException("只有超级管理员可管理此账号");
        if (existing.status === 0)
            return ResultData.fail(AppHttpCode.USER_ACCOUNT_FORBIDDEN, "当前用户已被禁用，不可更新用户信息");
        const roleIds = dto.roleIds || [];
        // 这个端点也能改角色归属,是「把自己加进角色」的第二条路径。
        // roleIds 是覆盖式的,所以「新增」= 传进来的里面有当前还没有的
        if (dto.roleIds) {
            const held = (await this.findUserRoleByUserId(dto.id)).map(String);
            const adding = roleIds.map(String).filter((r) => !held.includes(r));
            await this.assertNotSelfEscalating(actor, [dto.id], adding);
            await this.requireRoles(roleIds);
        }
        // 白名单,不是黑名单。原先是 classToPlain 后 delete roleIds——只挡掉知道的那一个,
        // 请求体里多带的 `type: 0` 会顺着 TypeORM update 写进列,持 platform:user:write
        // 的普通管理员就能把任意账号(含自己)提成超管。
        const userInfo = Object.fromEntries(Object.entries(_pick(classToPlain(dto), ["fullName", "phoneNum", "email", "avatar"])).filter(([, value]) => value !== undefined));
        if (Object.values(userInfo).some(value => typeof value !== "string")) throw new BadRequestException("Profile fields are invalid");
        for (const key of Object.keys(userInfo)) if (typeof userInfo[key] === "string") userInfo[key] = userInfo[key].trim();
        for (const key of ["email", "phoneNum"]) {
            if (!userInfo[key]) continue;
            const other = await this.userRepo.findOne({ [key]: userInfo[key] });
            if (other && String(other.id) !== String(dto.id)) throw new BadRequestException("Contact information is already in use");
        }
        await databaseTransaction(getManager(), async (manager) => {
            if (dto.roleIds !== undefined) {
                await manager.delete(UserRoleEntity, { userId: dto.id });
                if (roleIds.length) await manager.save(UserRoleEntity, plainToClass(UserRoleEntity, roleIds.map(roleId => ({ userId: dto.id, roleId }))));
            }
            if (Object.keys(userInfo).length) await manager.update(UserEntity, dto.id, userInfo);
        });

        return ResultData.ok();
    }

    /**
     * 启用 / 禁用 用户
     * @param userId
     * @param status
     * @returns
     */
    async updateStatus(userId: string, status: 0 | 1, currUserId: string): Promise<ResultData> {
        if (String(userId) === String(currUserId))
            return ResultData.fail(AppHttpCode.USER_FORBIDDEN_UPDATE, "当前登录用户状态不可更改");
        const existing = await this.findOneById(userId);
        if (!existing?.id) return ResultData.fail(AppHttpCode.USER_NOT_FOUND, "当前用户不存在或已删除");
        if (existing.type === UserType.SUPER_ADMIN)
            return ResultData.fail(AppHttpCode.USER_FORBIDDEN_UPDATE, "超管帐号状态禁止更改");
        if (existing.status === status) return ResultData.ok();
        const { affected } = await this.userRepo.update(userId, { status, credentialVersion: () => "credential_version + 1" });
        if (!affected) return ResultData.fail(AppHttpCode.SERVICE_ERROR, "更新失败，请稍后尝试");
        emitAdminCredentialChanged(userId, "status");
        return ResultData.ok();
    }

    async updateOwnProfile(userId: string, input: UpdateOwnProfileDto): Promise<ResultData> {
        const fields = ["fullName", "email", "phoneNum"];
        if (!Object.keys(input).length || Object.entries(input).some(([key, value]) => !fields.includes(key) || typeof value !== "string")) throw new BadRequestException("Profile fields are invalid");
        const values = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]));
        for (const key of ["email", "phoneNum"]) {
            if (!values[key]) continue;
            const existing = await this.userRepo.findOne({ [key]: values[key] });
            if (existing && String(existing.id) !== String(userId)) throw new BadRequestException("Contact information is already in use");
        }
        await this.userRepo.update({ id: userId, isDeleted: UserDeleted.NO, status: UserStatus.NORMAL }, values);
        return ResultData.ok();
    }

    async changePasswordByOldPassword(userId: string, oldPassword: string, newPassword: string): Promise<ResultData> {
        const { isExisting, data, code, message } = await this._checkUser(userId);

        if (!isExisting) {
            return ResultData.fail(code, message);
        }

        const isEqual = await compare(oldPassword, data.password);

        if (!isEqual) {
            return ResultData.fail(AppHttpCode.USER_PASSWORD_INVALID, "原始密码不正确");
        }

        this.validateNewPassword(newPassword);
        const salt = await genSalt();
        const password = await hash(newPassword, salt);
        const updated = await this.userRepo.createQueryBuilder().update(UserEntity)
            .set({ password, salt, credentialVersion: () => "credential_version + 1" })
            .where("id = :id AND credential_version = :version", { id: userId, version: data.credentialVersion }).execute();
        if (!updated.affected) throw new BadRequestException("Credentials changed; sign in again");
        emitAdminCredentialChanged(userId, "password");
        return ResultData.ok();
    }

    private validateNewPassword(value: string): void {
        if (typeof value !== "string" || value.length < 8 || Buffer.byteLength(value, "utf8") > 72 || !value.trim())
            throw new BadRequestException("New password must contain at least 8 characters and at most 72 UTF-8 bytes");
    }

    async completePasswordRecovery(payload: AdminTokenPayload, newPassword: string): Promise<ResultData> {
        if (payload.mosaicEmbed || payload.purpose !== "password-change" || !await this.isCurrentCredential(payload)) throw new UnauthorizedException();
        this.validateNewPassword(newPassword);
        const { data } = await this._checkUser(payload.id);
        if (!data || await compare(newPassword, data.password)) throw new BadRequestException("Choose a different password");
        const salt = await genSalt(), password = await hash(newPassword, salt);
        const updated = await this.userRepo.createQueryBuilder().update(UserEntity)
            .set({ password, salt, mustChangePassword: false, temporaryPasswordExpiresAt: null, credentialVersion: () => "credential_version + 1" })
            .where("id = :id AND credential_version = :version AND must_change_password = :required AND temporary_password_expires_at > :now AND status = 1 AND is_deleted = 1",
                { id: payload.id, version: payload.credentialVersion, required: true, now: Date.now() }).execute();
        if (!updated.affected) throw new UnauthorizedException("Recovery credential consumed or expired");
        emitAdminCredentialChanged(payload.id, "recovery");
        // The credential update is committed. Never report an unchanged password if state allocation fails.
        try { return ResultData.ok({ passwordChanged: true, ...await this.sessions.create(payload.id, payload.credentialVersion + 1) }); }
        catch { return ResultData.ok({ passwordChanged: true, requiresLogin: true }); }
    }

    /** 返回本次随机临时口令；调用方不得将响应写入操作日志。 */
    async resetPassword(userId: string, actor: UserEntity): Promise<ResultData> {
        if (String(userId) === String(actor.id)) throw new ForbiddenException("请在个人中心验证旧密码后改密");
        const { isExisting, data: userData, code, message } = await this._checkUser(userId);

        if (!isExisting) {
            return ResultData.fail(code, message);
        }
        if (Number(userData.type) === UserType.SUPER_ADMIN && Number(actor.type) !== UserType.SUPER_ADMIN) throw new ForbiddenException("只有超级管理员可管理此账号");

        if (userData.status === 0) {
            return ResultData.fail(AppHttpCode.USER_ACCOUNT_FORBIDDEN, "当前用户已被禁用，不可重置用户密码");
        }

        const temporaryPassword = randomBytes(24).toString("base64url");
        const expiresAt = Date.now() + 60 * 60 * 1000;
        const salt = await genSalt();
        const user = {
            salt,
            password: await hash(temporaryPassword, salt),
            credentialVersion: () => "credential_version + 1",
            mustChangePassword: true,
            temporaryPasswordExpiresAt: expiresAt,
        };
        const { affected } = await databaseTransaction(getManager(), async (transactionalEntityManager) => {
            return await transactionalEntityManager.update<UserEntity>(UserEntity, userId, user);
        });
        if (!affected) {
            return ResultData.fail(AppHttpCode.SERVICE_ERROR, "重置失败，请稍后重试");
        }
        emitAdminCredentialChanged(userId, "reset");
        return ResultData.ok({ temporaryPassword, expiresAt, requiresPasswordChange: true });
    }

    /**
     * 检验用户是不存在
     * @param userId
     * @returns
     */
    private async _checkUser(userId: string) {
        const user = await this.userRepo
            .createQueryBuilder("user")
            .where({ id: userId, isDeleted: UserDeleted.NO })
            .select([
                "user.id",
                "user.account",
                "user.fullName",
                "user.phoneNum",
                "user.email",
                "user.status",
                "user.avatar",
                "user.type",
                "user.credentialVersion",
            ])
            .addSelect("user.password")
            .addSelect("user.salt")
            .getOne();

        return {
            isExisting: Boolean(user),
            data: user,
            code: AppHttpCode.USER_NOT_FOUND,
            message: "用户不存在或已删除，操作失败",
        };
    }

    /**
     * 非超管把自己加进某个角色 = 直接给自己发权限（回流路径 R2）。
     *
     * 判据只看**主体与对象的关系**，不看主体持有什么码——后者会随权限模型演化，
     * 前者不会。移出自己不拦：移出不扩大权力。
     *
     * 两条写入路径都要经过这里（`POST /user/role/update` 与 `PUT /user` 的 roleIds），
     * 只拦一条等于没拦。
     */
    private async assertNotSelfEscalating(actor: UserEntity, userIds: string[], addingRoleIds: string[]) {
        if (Number(actor?.type) === UserType.SUPER_ADMIN) return;
        if (!userIds.map(String).includes(String(actor.id))) return;
        if (!addingRoleIds.length) return;
        throw new ForbiddenException("不能把自己加入角色。需要调整请找超级管理员");
    }

    private async requireRoles(roleIds: string[]): Promise<void> {
        const unique = [...new Set(roleIds.map(String))];
        if (unique.length && (await this.roleRepo.findByIds(unique)).length !== unique.length) throw new BadRequestException("Role does not exist");
    }

    /** 查询用户列表 */
    async findList(dto: FindUserListDto): Promise<ResultData> {
        const { account, fullName, status, roleId } = dto;
        // Query 参数在运行时是字符串；管理端长期传 pageSize，而旧 DTO 只认
        // size，导致 undefined * "1" 变成 NaN 并被 TypeORM 的 skip() 拒绝。
        // 两个名字都兼容，分页统一按面向用户的 1-based page 计算 offset。
        const requestedPage = Number(dto.page);
        const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
        const requestedSize = Number(dto.size ?? dto.pageSize);
        const size = Number.isInteger(requestedSize) && requestedSize > 0 ? Math.min(requestedSize, 100) : 20;
        const selectFields = [
            "su.id",
            "su.fullName",
            "su.account",
            "su.phoneNum",
            "su.email",
            "su.status",
            "su.avatar",
            "su.type",
            "su.lastLoginTime",
        ];
        const where: any = {
            // 没有删除过的
            isDeleted: UserDeleted.NO,
        };
        if (status !== undefined && status !== null && String(status) !== "") where.status = Number(status);
        account && (where.account = Like(`%${account}%`));
        fullName && (where.fullName = Like(`%${fullName}%`));

        const connection = getConnection()
            .createQueryBuilder("op_sys_user", "su")
            .select(selectFields)
            .leftJoinAndSelect("op_sys_user_role", "sur", "sur.user_id = su.id")
            .leftJoinAndMapMany("su.roles", "op_sys_role", "sr", "sr.id = sur.role_id");

        if (roleId) {
            connection.where("sur.role_id = :roleId", { roleId });
        }

        const [list, total] = await connection
            .andWhere(where)
            .orderBy("su.id", "DESC")
            .skip(size * (page - 1))
            .take(size)
            .getManyAndCount();

        return ResultData.ok({ list, total });
    }

    /** 查询单个用户 */
    async findOne(id: string): Promise<ResultData> {
        const user = await this.findOneById(id);
        if (!user?.id) {
            return ResultData.fail(AppHttpCode.USER_NOT_FOUND, "该用户不存在或已删除");
        }
        return ResultData.ok(classToPlain(user));
    }

    /** 查询单个用户所拥有的角色 id */
    async findUserRole(id: string): Promise<ResultData> {
        const roleIds = await this.findUserRoleByUserId(id);
        return ResultData.ok(roleIds);
    }

    /**
     * 提升 / 降级超级管理员。
     *
     * 在这个接口之前，平台侧**没有任何办法造出第二个超管**：`type=0` 只在
     * `setup.service` 初始化时写入一次，而 `type` 已被钉死在服务端（不接受请求体注入），
     * 于是唯一的路子是直接改库。
     *
     * 端点挂 `@RequireSuperAdmin()`——**这是它在 mosaic-core 里的第一次真实使用**。
     * 守卫里它在码校验之前就判完：非 `type=0` 直接 403，持什么码都没用。
     * 也因此它不消费权限码，两个扫描器都为它单列了一类；不单列的话，
     * 因为 `user.controller` 有类级 `@PermResource`，这个端点会被推导成
     * `platform:user:write`，基线于是声称持该码的普通管理员能进。
     *
     * 唯一的硬约束是**不能降掉最后一个超管**：降完就没有 `type=0` 了，
     * 而造超管的接口自己要求 `type=0`——系统会永久锁死，只能改库救。
     */
    async updateSuperAdmin(userId: string, isSuperAdmin: boolean, actor: UserEntity): Promise<ResultData> {
        const target = await this.userRepo.findOne({ id: userId, isDeleted: UserDeleted.NO });
        if (!target) {
            return ResultData.fail(AppHttpCode.USER_NOT_FOUND, "该用户不存在或已删除");
        }

        const was = Number(target.type) === UserType.SUPER_ADMIN;
        if (was === isSuperAdmin) {
            return ResultData.ok({
                userId,
                account: target.account,
                before: was,
                after: was,
                changed: false,
            });
        }

        if (!isSuperAdmin) {
            // 只数**在用**的超管。软删的账号登不进来，不能拿它当"还剩一个"的依据——
            // 那会允许把最后一个可用超管降掉，然后系统只能靠改库恢复
            const remaining = await this.userRepo.count({
                type: UserType.SUPER_ADMIN,
                isDeleted: UserDeleted.NO,
            });
            if (remaining <= 1) {
                throw new ForbiddenException(
                    "不能降级最后一个超级管理员：降完之后没有任何接口能再造出超管，只能改库恢复",
                );
            }
        }

        await this.userRepo.update(userId, {
            type: isSuperAdmin ? UserType.SUPER_ADMIN : UserType.ORDINARY_USER,
        });

        return ResultData.ok({
            userId,
            account: target.account,
            operator: actor?.account,
            before: was,
            after: isSuperAdmin,
            changed: true,
        });
    }

    /** 生成用户角色关系, 单个角色， 多个用户 */
    async createOrCancelUserRole(
        userIds: string[],
        roleId: string,
        createOrCancel: "create" | "cancel",
        actor: UserEntity,
    ): Promise<ResultData> {
        await this.assertNotSelfEscalating(actor, userIds, createOrCancel === "create" ? [roleId] : []);
        await this.requireRoles([roleId]);
        const targets = await this.userRepo.find({ where: { id: In(userIds), isDeleted: UserDeleted.NO } });
        if (targets.length !== new Set(userIds.map(String)).size) throw new BadRequestException("User does not exist");
        if (Number(actor.type) !== UserType.SUPER_ADMIN && targets.some(user => Number(user.type) === UserType.SUPER_ADMIN)) throw new ForbiddenException("只有超级管理员可管理此账号");
        const res = await databaseTransaction(getManager(), async (transactionalEntityManager) => {
            if (createOrCancel === "create") {
                const dto = plainToClass(
                    UserRoleEntity,
                    userIds.map((userId) => {
                        return { roleId, userId };
                    }),
                );
                return await transactionalEntityManager.save<UserRoleEntity>(dto);
            } else {
                return await transactionalEntityManager.delete(UserRoleEntity, { roleId, userId: In(userIds) });
            }
        });
        if (res) {
            return ResultData.ok();
        } else
            return ResultData.fail(
                AppHttpCode.SERVICE_ERROR,
                `${createOrCancel === "create" ? "添加" : "取消"}用户关联失败`,
            );
    }

    /**
     * @param roleId 角色 id
     * @param isCorrelation 是否相关联， true 查询拥有当前 角色的用户， false 查询无当前角色的用户
     */
    private async findUserByRoleId(
        roleId: string,
        page: number,
        size: number,
        isCorrelation: boolean,
    ): Promise<ResultData> {
        let res;
        if (isCorrelation) {
            res = await getConnection()
                .createQueryBuilder("op_sys_user", "su")
                .leftJoinAndSelect("op_sys_user_role", "ur", "ur.user_id = su.id")
                .where("su.status = 1 and ur.role_id = :roleId", { roleId })
                .skip(size * page)
                .take(size)
                .getManyAndCount();
        } else {
            res = await getConnection()
                .createQueryBuilder("op_sys_user", "su")
                .where((qb: any) => {
                    const subQuery = qb
                        .subQuery()
                        .select(["sur.user_id"])
                        .from("op_sys_user_role", "sur")
                        .where("sur.role_id = :roleId", { roleId })
                        .getQuery();
                    return `su.status = 1 and su.id not in ${subQuery}`;
                })
                .skip(size * page)
                .take(size)
                .getManyAndCount();
        }
        return ResultData.ok({ list: classToPlain(res[0]), total: res[1] });
    }

    /** 根据用户id 查询角色 id 集合 */
    async findUserRoleByUserId(id: string): Promise<number[]> {
        const roles = await this.userRoleRepo.find({
            select: ["roleId"],
            where: { userId: id },
        });
        const roleIds = roles.map((v) => v.roleId);
        return roleIds;
    }

    /** Short user delegation; never expose the platform's primary session to child code. */
    async mintEmbedToken(parent: AdminTokenPayload, embed: { ownerKey: string; serviceKey: string; scope: string }): Promise<{ token: string; expiresIn: number }> {
        if (parent.mosaicEmbed || parent.purpose !== "normal" || !await this.isCurrentCredential(parent)) throw new UnauthorizedException();
        const record = await this.sessions.read(parent);
        if (!record) throw new UnauthorizedException();
        const expiresIn = Math.min(120, Math.floor((record.expiresAt - Date.now()) / 1000), parent.exp! - Math.floor(Date.now() / 1000));
        if (expiresIn <= 0) throw new UnauthorizedException();
        return { token: this.jwtService.sign({ id: parent.id, credentialVersion: parent.credentialVersion, purpose: "normal", type: ADMIN_TOKEN_TYPE, parentSid: parent.sid, mosaicEmbed: embed }, { expiresIn, audience: `mosaic-embed:${embed.serviceKey}` }), expiresIn };
    }

    async isCurrentCredential(payload: AdminTokenPayload): Promise<boolean> {
        if (!expectedAdminTokenAudience(payload)) return false;
        if (!payload?.id || !Number.isSafeInteger(payload.credentialVersion)) return false;
        if (!await this.sessions.read(payload)) return false;
        let actor: UserEntity;
        try {
            actor = await this.userRepo.findOne({ id: String(payload.id), isDeleted: UserDeleted.NO, status: UserStatus.NORMAL }, { select: ["id", "credentialVersion", "mustChangePassword", "temporaryPasswordExpiresAt"] });
        } catch { throw new ServiceUnavailableException("Administrator credential state unavailable"); }
        return !!actor && actor.credentialVersion === payload.credentialVersion &&
            (payload.purpose === "password-change" ? actor.mustChangePassword && actor.temporaryPasswordExpiresAt > Date.now() : !actor.mustChangePassword);
    }

    /** 校验 token */
    async verifyToken(token: string, options: { allowPasswordChange?: boolean; ignoreExpiration?: boolean } = {}): Promise<AdminTokenPayload | null> {
        let payload: AdminTokenPayload;
        try {
            const raw = token.replace(/^Bearer\s+/i, "");
            if (!raw) return null;
            const decoded = this.jwtService.decode(raw) as AdminTokenPayload | null;
            const expectedAudience = expectedAdminTokenAudience(decoded);
            if (!expectedAudience) return null;
            payload = this.jwtService.verify(raw, { ignoreExpiration: options.ignoreExpiration === true, audience: expectedAudience }) as AdminTokenPayload;
        } catch (error) {
            return null;
        }
        if (!expectedAdminTokenAudience(payload)) return null;
        if (payload.purpose === "password-change" && !options.allowPasswordChange) return null;
        return await this.isCurrentCredential(payload) ? payload : null;
    }
}
