import { Module, forwardRef } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { AuthModule } from "../auth/auth.module";
import { RoleModule } from "../role/role.module";

import { BaseController } from "./base.controller";
import { UserEntity } from "./user.entity";
import { UserService } from "./user.service";
import { LoginProtectionService } from "./login-protection.service";
import { AdminSessionService } from "./admin-session.service";
import { UserController } from "./user.controller";
import { UserRoleEntity } from "./user-role.entity";
import { RoleEntity } from "../role/entities/role.entity";
import { AuthConnectionEntity } from "../client-auth/entities/auth-connection.entity";

@Module({
    imports: [
        TypeOrmModule.forFeature([UserEntity, UserRoleEntity, RoleEntity, AuthConnectionEntity]),
        forwardRef(() => AuthModule),
        forwardRef(() => RoleModule),
    ],
    providers: [LoginProtectionService, AdminSessionService, UserService],
    controllers: [BaseController, UserController],
    exports: [UserService, AdminSessionService, LoginProtectionService],
})
export class UserModule {}
