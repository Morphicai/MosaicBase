import { Controller, Post } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AllowAnonymous } from "../shared/decorators/auth.decorators";
import { ServiceInstallEntity } from "./entities/service-install.entity";

/** 与 optimus-manifest.json 里 install.version 保持一致,判等只看这个数值 */
const CURRENT_INSTALL_VERSION = 1;
const SELF_KEY = "order-service";

/**
 * install 端点(subapp-lifecycle-protocol 协议实现)。
 *
 * 幂等:多次调用(包括并发调用)只留一行记录,不因重复调用报错或产生
 * 副作用(Requirement 4.2)。匿名访问,不校验任何凭据(Requirement 4.1)。
 *
 * 当前只是最小标记实现——写一行"本服务已完成安装"的记录,不涉及真正的
 * 业务种子数据(角色/权限/初始配置),那是独立的产品决策,不在本次范围。
 *
 * 与 packages/partner-service/marketing-service 的同名 controller 逐字节
 * 相同(除 SELF_KEY 常量值外)——两个子应用遵循同一份最小协议实现,没有
 * 可断言的服务身份差异。改这份文件时记得同步改另外两份,改到出现真实
 * 差异那天再拆开各自维护。
 */
@ApiTags("服务安装")
@Controller()
export class InstallController {
    constructor(
        @InjectRepository(ServiceInstallEntity)
        private readonly repo: Repository<ServiceInstallEntity>,
    ) {}

    @Post(".well-known/optimus-install")
    @ApiOperation({ summary: "子应用安装端点(平台 Install_Reconciler 调用)" })
    @AllowAnonymous("internal")
    async install(): Promise<{ ok: true }> {
        try {
            await this.repo.insert({ key: SELF_KEY, installVersion: CURRENT_INSTALL_VERSION });
        } catch (error: any) {
            // 主键冲突 = 已经装过一次(先前调用或并发的另一次调用已经插入成功)。
            // 这正是幂等语义要覆盖的场景,不是真正的错误——吞掉即可,不重新抛出。
            // 其它类型的异常(如数据库连不上)会照常抛出,不在这里误吞
            // better-sqlite3 的主键冲突 code 是 SQLITE_CONSTRAINT_PRIMARYKEY,
            // 唯一索引冲突是 SQLITE_CONSTRAINT_UNIQUE——都以 SQLITE_CONSTRAINT
            // 开头(驱动源码验证过,不是猜测),用前缀匹配覆盖两种情况,不写死
            // 某一个具体值
            const isDuplicateKeyError =
                String(error?.code ?? "").startsWith("SQLITE_CONSTRAINT") || // sqlite/better-sqlite3
                error?.code === "ER_DUP_ENTRY" || // mysql
                error?.code === "23505"; // postgres
            if (!isDuplicateKeyError) throw error;
        }
        return { ok: true };
    }
}
