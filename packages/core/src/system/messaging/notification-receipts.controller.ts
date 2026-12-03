import { Controller, HttpCode, Param, Post, Req, UnauthorizedException } from "@nestjs/common";
import { InjectConnection } from "@nestjs/typeorm";
import { Request } from "express";
import { Connection } from "typeorm";
import { databaseTransaction } from "../../shared/database/transaction";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { NotificationConnectionsService } from "./notification-connections.service";
import { lockReceiptConnection, saveReceipt } from "./notification-receipts.store";

@Controller("messaging/receipts")
export class NotificationReceiptsController {
    constructor(@InjectConnection() private readonly db: Connection, private readonly connections: NotificationConnectionsService) {}

    @Post(":connectionId")
    @AnonymousAuth("external")
    @HttpCode(200)
    async receive(@Param("connectionId") connectionId: string, @Req() request: Request) {
        if (!/^[a-f0-9-]{36}$/.test(connectionId) || !Buffer.isBuffer(request.body)) {
            throw new UnauthorizedException("MESSAGE_SIGNATURE_INVALID");
        }
        const verifier = await this.connections.receiptVerifier(connectionId);
        const receipt = await verifier.verify(request.body, request.headers);
        if (receipt) await databaseTransaction(this.db.manager, async manager => {
            const current = await lockReceiptConnection(manager, connectionId);
            // 验签通过后、落库前复核回执配置未变：轮换密钥后迟到的旧回执不再接受。
            if (!current || await this.connections.receiptRef(connectionId, manager) !== verifier.ref) throw new UnauthorizedException("MESSAGE_SIGNATURE_INVALID");
            await saveReceipt(manager, connectionId, receipt);
        });
        return {};
    }
}
