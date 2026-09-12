import { Injectable, Logger, BadRequestException, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, getManager, Repository } from "typeorm";
import { PaymentCallbackHeaders } from "./interfaces/payment-provider.interface";
import { PaymentProviderRegistry } from "./services/payment-provider-registry.service";
import { OrderEventService } from "./services/order-event.service";
import { ProductValidatorService } from "./services/product-validator.service";
import { ProductCatalogService } from "./services/product-catalog.service";
import { OrderFulfillmentService } from "./services/order-fulfillment.service";
import { OrderEntity, OrderStatus } from "./entities/order.entity";
import { CreateOrderResponseDto, CreateOrderWithAuthDto } from "./dto/create-order.dto";
import { QueryOrderDto, OrderListResponseDto, OrderInfoDto } from "./dto/query-order.dto";
import { OrderPaymentStatusDto, OrderPaymentDetailDto } from "./dto/order-payment-status.dto";
import { ProductListResponseDto } from "./dto/product.dto";
import { ResultData } from "../../shared/utils/result";


/**
 * 订单服务
 */
@Injectable()
export class OrderService {
    private readonly logger = new Logger(OrderService.name);

    constructor(
        @InjectRepository(OrderEntity)
        private readonly orderRepository: Repository<OrderEntity>,
        private readonly paymentProviderRegistry: PaymentProviderRegistry,
        private readonly orderEventService: OrderEventService,
        private readonly productValidatorService: ProductValidatorService,
        private readonly productCatalogService: ProductCatalogService,
        private readonly orderFulfillmentService: OrderFulfillmentService,
    ) {}

    /**
     * 生成订单号
     * 格式: ord_时间戳_uid后6位_随机4位
     * 示例: ord_1701345625_829117_a3f9
     * @param uid 用户ID
     * @returns 订单号
     */
    private generateOrderNo(uid: string): string {
        const timestamp = Math.floor(Date.now() / 1000); // 秒级时间戳

        // 取 uid 后6位
        const uidSuffix = uid.slice(-6);

        // 生成4位随机字符串（小写字母+数字）
        const random = Math.random().toString(36).substring(2, 6);

        return `ord_${timestamp}_${uidSuffix}_${random}`;
    }

    /**
     * 创建订单
     * @param createOrderDto 创建订单请求
     * @param uid 用户ID（从 Guard 验证后获取）
     * @returns 订单信息
     */
    async createOrderWithAuth(createOrderDto: CreateOrderWithAuthDto, uid: string): Promise<ResultData> {
        try {
            const product = await this.productCatalogService.findActiveByCode(createOrderDto.productId);
            if (!product) {
                throw new BadRequestException(`商品不存在或未上架: ${createOrderDto.productId}`);
            }

            const validationResult = this.productValidatorService.validate(createOrderDto);
            if (!validationResult.valid) {
                throw new BadRequestException({ message: "订单参数验证失败", errors: validationResult.errors });
            }

            const orderAmount = Number(product.price);
            if (createOrderDto.amount !== undefined && Number(createOrderDto.amount) !== Number(product.price)) {
                this.logger.warn(
                    `订单金额与产品价格不一致: productPrice=${product.price}, requestAmount=${createOrderDto.amount}`,
                );
            }
            const isFreeOrder = orderAmount === 0;
            const provider = isFreeOrder ? undefined : this.paymentProviderRegistry.selectProvider(createOrderDto.provider);
            const orderNo = this.generateOrderNo(uid);
            const status = isFreeOrder ? OrderStatus.PAID : OrderStatus.PENDING;
            const payTime = isFreeOrder ? new Date() : null;

            const savedOrder = await getManager().transaction(async (manager: EntityManager) => {
                const order = manager.getRepository(OrderEntity).create({
                    orderNo,
                    uid,
                    productId: product.productCode,
                    productSnapshot: {
                        productCode: product.productCode,
                        productName: product.productName,
                        price: Number(product.price),
                        currency: product.currency,
                        version: product.version,
                        fulfillmentKey: product.fulfillmentKey,
                    },
                    amount: orderAmount,
                    status,
                    payType: provider ? provider.getProviderCode() : null,
                    cpOrderNo: createOrderDto.cpOrderNo,
                    roleName: createOrderDto.roleName,
                    serverName: createOrderDto.serverName,
                    extrasParams: createOrderDto.extrasParams,
                    payTime,
                });
                const saved = await manager.getRepository(OrderEntity).save(order);
                await this.orderEventService.record(
                    {
                        orderNo: saved.orderNo,
                        eventType: "order_created",
                        statusBefore: null,
                        statusAfter: saved.status,
                        success: true,
                        payload: {
                            uid: saved.uid,
                            productId: saved.productId,
                            amount: Number(saved.amount),
                            freeOrder: isFreeOrder,
                            providerCode: saved.payType || null,
                        },
                    },
                    manager,
                );
                return saved;
            });

            this.logger.log(
                `订单创建成功: orderNo=${orderNo}, uid=${uid}, productId=${createOrderDto.productId}, isFree=${isFreeOrder}`,
            );

            if (isFreeOrder) {
                try {
                    await this.processOrderByProduct(savedOrder);
                    this.logger.log(`免费订单自动发货成功: orderNo=${orderNo}`);
                } catch (error) {
                    this.logger.error(`免费订单自动发货失败: orderNo=${orderNo}, error=${error.message}`);
                }
            }

            const response: CreateOrderResponseDto = {
                orderId: savedOrder.id.toString(),
                orderNo: savedOrder.orderNo,
                uid: savedOrder.uid,
                productId: savedOrder.productId,
                amount: Number(savedOrder.amount),
                status: savedOrder.status,
                createdAt: savedOrder.createDate.toISOString(),
                payType: savedOrder.payType,
            };
            return ResultData.ok(response);
        } catch (error) {
            this.logger.error(`订单创建失败: ${error.message}`, error.stack);
            throw error;
        }
    }

    /** 发起订单支付并返回供应商统一支付凭证。 */
    async initiatePayment(orderNo: string, uid: string): Promise<ResultData> {
        let order: OrderEntity | undefined;
        try {
            order = (await this.orderRepository.findOne({ where: { orderNo, uid } })) || undefined;
            if (!order) {
                throw new NotFoundException(`订单不存在: ${orderNo}`);
            }
            if (order.status !== OrderStatus.PENDING) {
                throw new BadRequestException(`订单状态不是待支付: ${order.status}`);
            }
            if (!order.payType) {
                throw new BadRequestException("订单未绑定支付渠道");
            }

            const credential = await this.paymentProviderRegistry.createPayment(order.payType, order);
            await this.orderEventService.record({
                orderNo: order.orderNo,
                providerCode: order.payType,
                eventType: "payment_requested",
                statusBefore: order.status,
                statusAfter: order.status,
                success: true,
                payload: {
                    amount: Number(order.amount),
                    providerOrderNo: credential.providerOrderNo || null,
                },
            });
            return ResultData.ok(credential);
        } catch (error) {
            try {
                await this.orderEventService.record({
                    orderNo: order?.orderNo || orderNo,
                    providerCode: order?.payType || null,
                    eventType: "payment_requested",
                    statusBefore: order?.status || null,
                    statusAfter: order?.status || null,
                    success: false,
                    reason: error.message || "发起支付失败",
                });
            } catch (recordError) {
                this.logger.error(`发起支付失败事件写入失败: ${recordError.message}`, recordError.stack);
            }
            throw error;
        }
    }

    /**
     * 处理支付回调
     * @param params 支付回调原始参数
     * @returns 处理结果，成功返回 "SUCCESS"，失败返回错误信息
     */
    async handlePaymentCallback(
        providerCode: string | undefined,
        rawHeaders: PaymentCallbackHeaders,
        rawBody: Buffer,
    ): Promise<string> {
        const callbackOrderNo = this.tryReadOrderNo(rawBody);
        let resolvedProviderCode = providerCode;
        try {
            if (!resolvedProviderCode) {
                if (!callbackOrderNo) {
                    throw new BadRequestException("支付回调必须指定支付渠道");
                }
                const existingOrder = await this.orderRepository.findOne({ where: { orderNo: callbackOrderNo } });
                if (!existingOrder || !existingOrder.payType) {
                    throw new NotFoundException(`无法根据回调确定支付渠道: ${callbackOrderNo}`);
                }
                resolvedProviderCode = existingOrder.payType;
            }

            let paymentData;
            try {
                paymentData = await this.paymentProviderRegistry.verifyCallback(resolvedProviderCode, rawHeaders, rawBody);
            } catch (error) {
                await this.recordCallbackFailure(callbackOrderNo, resolvedProviderCode, error);
                throw error;
            }

            const initialOrder = await this.orderRepository.findOne({ where: { orderNo: paymentData.orderNo } });
            if (!initialOrder) {
                await this.orderEventService.record({
                    orderNo: paymentData.orderNo,
                    providerCode: resolvedProviderCode,
                    eventType: "payment_rejected",
                    success: false,
                    reason: "订单不存在",
                    payload: { uid: paymentData.uid, amount: paymentData.amount },
                });
                throw new NotFoundException(`订单不存在: ${paymentData.orderNo}`);
            }
            if (initialOrder.payType !== resolvedProviderCode) {
                await this.orderEventService.record({
                    orderNo: initialOrder.orderNo,
                    providerCode: resolvedProviderCode,
                    eventType: "payment_rejected",
                    statusBefore: initialOrder.status,
                    statusAfter: initialOrder.status,
                    success: false,
                    reason: "支付渠道与订单渠道不一致",
                    payload: { orderProviderCode: initialOrder.payType || null },
                });
                throw new BadRequestException("支付渠道与订单渠道不一致");
            }
            if (initialOrder.uid !== paymentData.uid) {
                await this.orderEventService.record({
                    orderNo: initialOrder.orderNo,
                    providerCode: resolvedProviderCode,
                    eventType: "payment_rejected",
                    statusBefore: initialOrder.status,
                    statusAfter: initialOrder.status,
                    success: false,
                    reason: "支付回调用户与订单不一致",
                    payload: { callbackUid: paymentData.uid },
                });
                throw new BadRequestException("支付回调用户与订单不一致");
            }
            if (Number(initialOrder.amount) !== Number(paymentData.amount)) {
                await this.orderEventService.record({
                    orderNo: initialOrder.orderNo,
                    providerCode: resolvedProviderCode,
                    eventType: "payment_rejected",
                    statusBefore: initialOrder.status,
                    statusAfter: initialOrder.status,
                    success: false,
                    reason: "支付金额与订单金额不一致",
                    payload: {
                        orderAmount: Number(initialOrder.amount),
                        callbackAmount: Number(paymentData.amount),
                    },
                });
                throw new BadRequestException("支付金额与订单金额不一致");
            }

            const transactionResult = await getManager().transaction(async (manager: EntityManager) => {
                const repository = manager.getRepository(OrderEntity);
                const order = await repository
                    .createQueryBuilder("order")
                    .setLock("pessimistic_write")
                    .where("order.order_no = :orderNo", { orderNo: paymentData.orderNo })
                    .getOne();
                if (!order) {
                    return { kind: "rejected" as const, reason: "订单不存在", status: undefined };
                }
                if (order.status === OrderStatus.PAID) {
                    await this.orderEventService.record(
                        {
                            orderNo: order.orderNo,
                            providerCode: resolvedProviderCode,
                            eventType: "payment_duplicate",
                            statusBefore: order.status,
                            statusAfter: order.status,
                            success: true,
                            reason: "订单已支付，重复回调",
                            payload: { providerOrderNo: paymentData.providerOrderNo || null },
                        },
                        manager,
                    );
                    return { kind: "duplicate" as const, order };
                }
                if (order.status !== OrderStatus.PENDING) {
                    return { kind: "rejected" as const, reason: `订单状态不正确: ${order.status}`, status: order.status };
                }

                const statusBefore = order.status;
                order.status = OrderStatus.PAID;
                order.payTime = paymentData.payTime;
                if (paymentData.providerOrderNo) {
                    order.channelOrderNo = paymentData.providerOrderNo;
                }
                if (paymentData.extrasParams) {
                    order.extrasParams = { ...order.extrasParams, ...paymentData.extrasParams };
                }
                await repository.save(order);
                await this.orderEventService.record(
                    {
                        orderNo: order.orderNo,
                        providerCode: resolvedProviderCode,
                        eventType: "payment_verified",
                        statusBefore,
                        statusAfter: order.status,
                        success: true,
                        payload: {
                            uid: order.uid,
                            amount: Number(order.amount),
                            providerOrderNo: paymentData.providerOrderNo || null,
                        },
                    },
                    manager,
                );
                return { kind: "paid" as const, order };
            });

            if (transactionResult.kind === "rejected") {
                await this.orderEventService.record({
                    orderNo: paymentData.orderNo,
                    providerCode: resolvedProviderCode,
                    eventType: "payment_rejected",
                    statusBefore: transactionResult.status,
                    statusAfter: transactionResult.status,
                    success: false,
                    reason: transactionResult.reason,
                });
                if (transactionResult.reason === "订单不存在") {
                    throw new NotFoundException(`订单不存在: ${paymentData.orderNo}`);
                }
                throw new BadRequestException(transactionResult.reason);
            }
            if (transactionResult.kind === "duplicate") {
                return "SUCCESS";
            }
            await this.processOrderByProduct(transactionResult.order);
            return "SUCCESS";
        } catch (error) {
            this.logger.error(`支付回调处理失败: ${error.message}`, error.stack);
            throw error;
        }
    }

    private tryReadOrderNo(rawBody: Buffer): string | undefined {
        try {
            const body = JSON.parse(rawBody.toString("utf8"));
            return typeof body?.orderNo === "string" ? body.orderNo : undefined;
        } catch (_error) {
            return undefined;
        }
    }

    private async recordCallbackFailure(orderNo: string | undefined, providerCode: string | undefined, error: any): Promise<void> {
        try {
            await this.orderEventService.record({
                orderNo: orderNo || null,
                providerCode: providerCode || null,
                eventType: "payment_rejected",
                success: false,
                reason: error.message || "支付回调验证失败",
            });
        } catch (recordError) {
            this.logger.error(`支付回调失败事件写入失败: ${recordError.message}`, recordError.stack);
        }
        if (!orderNo) {
            this.logger.warn(`支付回调失败但无法提取订单号: provider=${providerCode || "unknown"}, error=${error.message}`);
        }
    }

    /**
     * 根据产品ID处理订单（使用处理器模式）
     * @param order 订单实体
     */
    private async processOrderByProduct(order: OrderEntity): Promise<void> {
        this.logger.log(`处理订单履约: orderNo=${order.orderNo}, productId=${order.productId}`);
        const result = await this.orderFulfillmentService.fulfill(order);
        if (result.success) {
            this.logger.log(`订单履约成功: orderNo=${order.orderNo}, message=${result.message}`);
        } else {
            this.logger.error(`订单履约失败: orderNo=${order.orderNo}, message=${result.message}`);
        }
    }

    /**
     * 查询用户订单列表
     * @param uid 用户ID
     * @param queryDto 查询参数
     * @returns 订单列表
     */
    async getUserOrders(uid: string, queryDto: QueryOrderDto): Promise<ResultData> {
        try {
            const { status, productId, page = 1, pageSize = 10 } = queryDto;

            // 构建查询条件
            const queryBuilder = this.orderRepository.createQueryBuilder("order").where("order.uid = :uid", { uid });

            if (status) {
                queryBuilder.andWhere("order.status = :status", { status });
            }

            if (productId) {
                queryBuilder.andWhere("order.productId = :productId", { productId });
            }

            // 排序：按创建时间倒序
            queryBuilder.orderBy("order.createDate", "DESC");

            // 分页
            const skip = (page - 1) * pageSize;
            queryBuilder.skip(skip).take(pageSize);

            // 执行查询
            const [orders, total] = await queryBuilder.getManyAndCount();

            // 转换为响应格式
            const items: OrderInfoDto[] = orders.map((order) => ({
                id: order.id,
                orderNo: order.orderNo,
                uid: order.uid,
                productId: order.productId,
                productSnapshot: order.productSnapshot,
                amount: Number(order.amount),
                status: order.status,
                cpOrderNo: order.cpOrderNo,
                channelOrderNo: order.channelOrderNo,
                payType: order.payType,
                payTime: order.payTime,
                confirmTime: order.confirmTime,
                roleName: order.roleName,
                serverName: order.serverName,
                extrasParams: order.extrasParams,
                createDate: order.createDate,
                updateDate: order.updateDate,
            }));

            const response: OrderListResponseDto = {
                items,
                total,
                page,
                pageSize,
            };

            return ResultData.ok(response);
        } catch (error) {
            this.logger.error(`查询订单列表失败: ${error.message}`, error.stack);
            throw error;
        }
    }

    /**
     * 确认收货
     * @param orderNo 订单号
     * @param uid 用户ID
     * @returns 确认结果
     */
    async confirmReceipt(orderNo: string, uid: string): Promise<ResultData> {
        try {
            const result = await getManager().transaction(async (manager: EntityManager) => {
                const order = await manager
                    .getRepository(OrderEntity)
                    .createQueryBuilder("order")
                    .setLock("pessimistic_write")
                    .where("order.order_no = :orderNo", { orderNo })
                    .andWhere("order.uid = :uid", { uid })
                    .getOne();
                if (!order) {
                    throw new NotFoundException(`订单不存在: ${orderNo}`);
                }
                if (order.status !== OrderStatus.PAID) {
                    throw new BadRequestException(`订单状态不正确，无法确认收货: ${order.status}`);
                }
                const statusBefore = order.status;
                order.status = OrderStatus.CONFIRMED;
                order.confirmTime = new Date();
                await manager.getRepository(OrderEntity).save(order);
                await this.orderEventService.record(
                    {
                        orderNo: order.orderNo,
                        providerCode: null,
                        eventType: "order_confirmed",
                        statusBefore,
                        statusAfter: order.status,
                        success: true,
                        payload: { uid: order.uid },
                    },
                    manager,
                );
                return order;
            });
            return ResultData.ok({ orderNo: result.orderNo, status: result.status, confirmTime: result.confirmTime });
        } catch (error) {
            this.logger.error(`确认收货失败: ${error.message}`, error.stack);
            throw error;
        }
    }

    /**
     * 查询订单支付状态（C端接口）
     * @param orderNo 订单号
     * @param uid 用户ID
     * @returns 订单支付状态
     */
    async getPaymentStatus(orderNo: string, uid: string): Promise<ResultData> {
        try {
            const order = await this.orderRepository.findOne({
                where: { orderNo, uid },
            });

            if (!order) {
                throw new NotFoundException(`订单不存在: ${orderNo}`);
            }

            const response: OrderPaymentStatusDto = {
                orderNo: order.orderNo,
                status: order.status,
                isPaid: order.status === OrderStatus.PAID || order.status === OrderStatus.CONFIRMED,
                amount: Number(order.amount),
                productId: order.productId,
                productSnapshot: order.productSnapshot,
                payTime: order.payTime,
                cpOrderNo: order.cpOrderNo,
                channelOrderNo: order.channelOrderNo,
                roleName: order.roleName,
                serverName: order.serverName,
                extrasParams: order.extrasParams,
                createDate: order.createDate,
                updateDate: order.updateDate,
            };

            return ResultData.ok(response);
        } catch (error) {
            this.logger.error(`查询订单支付状态失败: ${error.message}`, error.stack);
            throw error;
        }
    }

    /**
     * 查询订单支付详情（C端接口）
     * @param orderNo 订单号
     * @param uid 用户ID
     * @returns 订单支付详情
     */
    async getPaymentDetail(orderNo: string, uid: string): Promise<ResultData> {
        try {
            const order = await this.orderRepository.findOne({
                where: { orderNo, uid },
            });

            if (!order) {
                throw new NotFoundException(`订单不存在: ${orderNo}`);
            }

            // 检查是否为订阅取消
            const isSubscriptionCancelled =
                order.extrasParams?.subscriptionStatus === "2" || order.extrasParams?.subReason !== undefined;

            const response: OrderPaymentDetailDto = {
                orderNo: order.orderNo,
                status: order.status,
                isPaid: order.status === OrderStatus.PAID || order.status === OrderStatus.CONFIRMED,
                amount: Number(order.amount),
                productId: order.productId,
                productSnapshot: order.productSnapshot,
                payTime: order.payTime,
                cpOrderNo: order.cpOrderNo,
                channelOrderNo: order.channelOrderNo,
                roleName: order.roleName,
                serverName: order.serverName,
                extrasParams: order.extrasParams,
                createDate: order.createDate,
                updateDate: order.updateDate,
                payType: order.payType,
                isSubscriptionCancelled,
            };

            return ResultData.ok(response);
        } catch (error) {
            this.logger.error(`查询订单支付详情失败: ${error.message}`, error.stack);
            throw error;
        }
    }

    /**
     * 轮询查询订单支付状态（C端轮询接口）
     * @param orderNo 订单号
     * @param uid 用户ID
     * @returns 订单支付状态（简化版）
     */
    async pollPaymentStatus(orderNo: string, uid: string): Promise<ResultData> {
        try {
            const order = await this.orderRepository.findOne({
                where: { orderNo, uid },
            });

            if (!order) {
                throw new NotFoundException(`订单不存在: ${orderNo}`);
            }

            const isPaid = order.status === OrderStatus.PAID || order.status === OrderStatus.CONFIRMED;

            const response = {
                orderNo: order.orderNo,
                status: order.status,
                isPaid,
                // 只有已支付才返回详细信息
                ...(isPaid && {
                    amount: Number(order.amount),
                    productId: order.productId,
                    payTime: order.payTime,
                    updateDate: order.updateDate,
                }),
            };

            return ResultData.ok(response);
        } catch (error) {
            this.logger.error(`轮询订单支付状态失败: ${error.message}`, error.stack);
            throw error;
        }
    }

    /**
     * 获取产品列表
     * @returns 产品列表
     */
    async getProducts(): Promise<ResultData> {
        try {
            const products = await this.productCatalogService.listActive();
            return ResultData.ok({
                products: products.map((product) => ({
                    id: product.productCode,
                    name: product.productName,
                    price: Number(product.price),
                    description: product.description,
                    currency: product.currency,
                })),
                total: products.length,
            });
        } catch (error) {
            this.logger.error(`获取商品列表失败: ${error.message}`, error.stack);
            throw error;
        }
    }

    /**
     * 获取商品参数要求
     * @param productId 产品ID
     * @returns 参数要求
     */
    async getProductParams(productId: string): Promise<ResultData> {
        try {
            // 验证产品是否存在
            const product = await this.productCatalogService.findActiveByCode(productId);
            if (!product) {
                throw new BadRequestException(`商品不存在或未上架: ${productId}`);
            }

            const requiredParams = this.productValidatorService.getRequiredParams(productId);
            const optionalParams = this.productValidatorService.getOptionalParams(productId);

            const response = {
                productId,
                requiredParams,
                optionalParams,
            };

            return ResultData.ok(response);
        } catch (error) {
            this.logger.error(`获取商品参数要求失败: ${error.message}`, error.stack);
            throw error;
        }
    }

    /**
     * Mock 支付（仅 development 环境）
     * @param orderNo 订单号
     * @param uid 用户ID
     * @returns Mock 支付结果
     */
    async mockPayment(orderNo: string, uid: string): Promise<ResultData> {
        try {
            const existingOrder = await this.orderRepository.findOne({ where: { orderNo, uid } });
            if (!existingOrder) {
                throw new NotFoundException(`订单不存在: ${orderNo}`);
            }
            if (existingOrder.status !== OrderStatus.PENDING) {
                throw new BadRequestException(`订单状态不是待支付: ${existingOrder.status}`);
            }
            const credential = await this.paymentProviderRegistry.createPayment("mock", existingOrder);

            const order = await getManager().transaction(async (manager: EntityManager) => {
                const repository = manager.getRepository(OrderEntity);
                const lockedOrder = await repository
                    .createQueryBuilder("order")
                    .setLock("pessimistic_write")
                    .where("order.order_no = :orderNo", { orderNo })
                    .andWhere("order.uid = :uid", { uid })
                    .getOne();
                if (!lockedOrder) {
                    throw new NotFoundException(`订单不存在: ${orderNo}`);
                }
                if (lockedOrder.status !== OrderStatus.PENDING) {
                    throw new BadRequestException(`订单状态不是待支付: ${lockedOrder.status}`);
                }
                const now = new Date();
                const statusBefore = lockedOrder.status;
                lockedOrder.status = OrderStatus.PAID;
                lockedOrder.payTime = now;
                lockedOrder.cpOrderNo = credential.providerOrderNo;
                lockedOrder.extrasParams = {
                    ...lockedOrder.extrasParams,
                    mock_payment: true,
                    mock_pay_time: now.toISOString(),
                };
                await repository.save(lockedOrder);
                await this.orderEventService.record(
                    {
                        orderNo: lockedOrder.orderNo,
                        providerCode: credential.providerCode,
                        eventType: "mock_payment",
                        statusBefore,
                        statusAfter: lockedOrder.status,
                        success: true,
                        payload: {
                            uid: lockedOrder.uid,
                            amount: Number(lockedOrder.amount),
                            providerOrderNo: credential.providerOrderNo,
                        },
                    },
                    manager,
                );
                return lockedOrder;
            });

            await this.processOrderByProduct(order);
            return ResultData.ok({
                message: "Mock 支付成功",
                orderNo: order.orderNo,
                status: order.status,
                payTime: order.payTime,
                amount: Number(order.amount),
            });
        } catch (error) {
            try {
                await this.orderEventService.record({
                    orderNo,
                    providerCode: "mock",
                    eventType: "mock_payment",
                    success: false,
                    reason: error.message || "Mock 支付失败",
                });
            } catch (recordError) {
                this.logger.error(`Mock 支付失败事件写入失败: ${recordError.message}`, recordError.stack);
            }
            this.logger.error(`Mock 支付失败: ${error.message}`, error.stack);
            throw error;
        }
    }

}
