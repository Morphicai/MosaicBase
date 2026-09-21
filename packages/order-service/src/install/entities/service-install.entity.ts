import { Entity, PrimaryColumn, Column, CreateDateColumn } from "typeorm";

/**
 * Observed_Install_State 在子应用侧的最小标记记录(subapp-lifecycle-protocol
 * 的 install 协议实现)。
 *
 * 只有一行,`key` 固定为 "order-service" 自身——这不是业务种子数据表,
 * 只回答"这个服务的安装动作有没有跑过一次"这一件事。真正的业务种子数据
 * (角色/权限/初始配置)属于后续独立设计,这里只是把协议链路跑通的最小实现
 * (design 决策见 subapp-lifecycle-protocol requirements.md "已知不在本
 * spec 范围内"一节:子应用具体装什么内容属于各子应用自己的实现细节)。
 *
 * 与 packages/partner-service/marketing-service 的同名 entity 逐字节
 * 相同(除表名不受影响、`key` 值在 install.controller.ts 里区分)。
 */
@Entity("op_biz_service_install")
export class ServiceInstallEntity {
    @PrimaryColumn({ type: "varchar", length: 50 })
    key: string;

    @Column({ type: "int", name: "install_version" })
    installVersion: number;

    @CreateDateColumn({ type: "datetime", name: "installed_at" })
    installedAt: Date;
}
