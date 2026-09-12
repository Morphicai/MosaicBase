import { BadRequestException, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import crypto from "crypto";
import {
    IPaymentProvider,
    PaymentCallbackHeaders,
    PaymentCallbackResult,
    PaymentCallbackRequest,
    PaymentCredential,
    PaymentQueryResult,
} from "../interfaces/payment-provider.interface";
import { OrderEntity } from "../entities/order.entity";

/** development 环境的支付供应商实现。 */
@Injectable()
export class MockPaymentProvider implements IPaymentProvider {
    private readonly logger = new Logger(MockPaymentProvider.name);
    private readonly isEnabled: boolean;
    private readonly signKey: string;

    constructor(private readonly configService: ConfigService) {
        const nodeEnv = this.configService.get<string>("NODE_ENV") || process.env.NODE_ENV || "production";
        this.isEnabled = nodeEnv === "development";
        this.signKey =
            this.configService.get<string>("PAYMENT_CALLBACK_SIGN_KEY") ||
            process.env.PAYMENT_CALLBACK_SIGN_KEY ||
            "";

        if (this.isEnabled) {
            this.logger.warn("Mock 支付供应商已启用（仅限 development 环境）");
        } else {
            this.logger.log("Mock 支付供应商已禁用（生产环境）");
        }
    }

    getProviderCode(): string {
        return "mock";
    }

    isAvailable(): boolean {
        return this.isEnabled;
    }

    async createPayment(_order: OrderEntity): Promise<PaymentCredential> {
        if (!this.isAvailable()) {
            throw new BadRequestException("Mock 支付供应商仅在 development 环境可用");
        }
        return {
            providerCode: this.getProviderCode(),
            // 发起支付只创建支付会话；订单必须等待回调/Mock 确认后才能变为 paid。
            status: "pending",
            providerOrderNo: `MOCK_CP_${Date.now()}`,
            expiresAt: new Date(Date.now() + 5 * 60 * 1000),
        };
    }

    async verifyCallback(_rawHeaders: PaymentCallbackHeaders, rawBody: Buffer): Promise<PaymentCallbackResult> {
        if (!this.isAvailable()) {
            throw new BadRequestException("Mock 支付供应商仅在 development 环境可用");
        }

        let params: PaymentCallbackRequest;
        try {
            params = JSON.parse(rawBody.toString("utf8")) as PaymentCallbackRequest;
        } catch (_error) {
            throw new BadRequestException("支付回调请求体不是有效 JSON");
        }

        if (
            !params.orderNo ||
            !params.uid ||
            !params.amount ||
            !params.payTime ||
            !params.sign ||
            !params.timestamp
        ) {
            throw new BadRequestException("缺少必需参数: orderNo, uid, amount, payTime, sign 或 timestamp");
        }

        this.validateTimestamp(params.timestamp);
        if (!this.signKey) {
            throw new BadRequestException("支付回调服务未配置，需要配置 PAYMENT_CALLBACK_SIGN_KEY");
        }

        const signParams: Record<string, any> = {
            orderNo: params.orderNo,
            uid: params.uid,
            amount: params.amount,
            payTime: params.payTime,
            timestamp: params.timestamp,
        };
        if (params.platformOrderNo) {
            signParams.platformOrderNo = params.platformOrderNo;
        }
        if (params.extrasParams) {
            signParams.extrasParams = JSON.stringify(params.extrasParams);
        }
        const sortedParams = Object.keys(signParams)
            .sort()
            .map((key) => `${key}=${signParams[key]}`)
            .join("&");
        const calculatedSign = crypto.createHmac("sha256", this.signKey).update(sortedParams).digest("hex");
        if (!this.safeEqualHex(calculatedSign, params.sign)) {
            throw new UnauthorizedException("支付回调签名验证失败");
        }

        const payTime = new Date(params.payTime);
        if (Number.isNaN(payTime.getTime())) {
            throw new BadRequestException(`支付时间格式无效: ${params.payTime}`);
        }
        const amount = Number(params.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
            throw new BadRequestException(`支付金额无效: ${params.amount}`);
        }

        return {
            orderNo: params.orderNo,
            uid: params.uid,
            amount,
            payTime,
            providerOrderNo: params.platformOrderNo,
            extrasParams: params.extrasParams,
        };
    }

    async queryStatus(order: OrderEntity): Promise<PaymentQueryResult> {
        if (!this.isAvailable()) {
            throw new BadRequestException("Mock 支付供应商仅在 development 环境可用");
        }
        return {
            providerCode: this.getProviderCode(),
            status: order.status,
            providerOrderNo: order.channelOrderNo,
            paidAt: order.payTime,
        };
    }

    private validateTimestamp(timestamp: string, tolerance = 5 * 60 * 1000): void {
        const timestampNum = parseInt(timestamp, 10);
        if (Number.isNaN(timestampNum)) {
            throw new BadRequestException(`时间戳格式无效: ${timestamp}`);
        }
        const timestampMs = timestampNum > 1000000000000 ? timestampNum : timestampNum * 1000;
        if (Math.abs(Date.now() - timestampMs) > tolerance) {
            throw new UnauthorizedException("请求已过期，请重新发起请求");
        }
    }

    private safeEqualHex(expected: string, received: string): boolean {
        const expectedBuffer = Buffer.from(expected, "utf8");
        const receivedBuffer = Buffer.from(String(received).toLowerCase(), "utf8");
        return expectedBuffer.length === receivedBuffer.length && crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
    }
}
