import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Req } from "@nestjs/common";
import { ClientUserAuth } from "../../shared/decorators/auth.decorators";
import { ResultData } from "../../shared/utils/result";
import type { CommerceRequest } from "./commerce.access";
import { SubscriptionActionDto } from "./commerce.dto";
import {
    CreateV2CheckoutDto,
    V2CheckoutConfirmDto,
    V2CheckoutFinishDto,
    V2CheckoutHandoffDto,
    V2CheckoutPayDto,
    V2CheckoutQuoteDto,
} from "./commerce-v2-checkout.dto";
import { CommerceV2CheckoutService } from "./commerce-v2-checkout.service";

@Controller("public/v2/apps/:appKey/checkouts")
@ClientUserAuth()
export class CommerceV2CheckoutController {
    constructor(private readonly checkouts: CommerceV2CheckoutService) {}

    @Post()
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async create(
        @Param("appKey") appKey: string,
        @Body() input: CreateV2CheckoutDto,
        @Req() request: CommerceRequest,
    ) {
        return ResultData.ok(await this.checkouts.create(appKey, request, input));
    }

    @Get(":checkoutId")
    @Header("Cache-Control", "private, no-store")
    async get(
        @Param("appKey") appKey: string,
        @Param("checkoutId", new ParseUUIDPipe({ version: "4" })) checkoutId: string,
        @Req() request: CommerceRequest,
    ) {
        return ResultData.ok(await this.checkouts.get(appKey, checkoutId, request));
    }

    @Post(":checkoutId/quote")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async quote(
        @Param("appKey") appKey: string,
        @Param("checkoutId", new ParseUUIDPipe({ version: "4" })) checkoutId: string,
        @Body() input: V2CheckoutQuoteDto,
        @Req() request: CommerceRequest,
    ) {
        return ResultData.ok(await this.checkouts.quote(appKey, checkoutId, request, input));
    }

    @Post(":checkoutId/confirm")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async confirm(
        @Param("appKey") appKey: string,
        @Param("checkoutId", new ParseUUIDPipe({ version: "4" })) checkoutId: string,
        @Body() input: V2CheckoutConfirmDto,
        @Req() request: CommerceRequest,
    ) {
        return ResultData.ok(await this.checkouts.confirm(appKey, checkoutId, request, input));
    }

    @Post(":checkoutId/handoff")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async handoff(
        @Param("appKey") appKey: string,
        @Param("checkoutId", new ParseUUIDPipe({ version: "4" })) checkoutId: string,
        @Body() input: V2CheckoutHandoffDto,
        @Req() request: CommerceRequest,
    ) {
        return ResultData.ok(await this.checkouts.handoff(appKey, checkoutId, request, input));
    }

    @Post(":checkoutId/pay")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async pay(
        @Param("appKey") appKey: string,
        @Param("checkoutId", new ParseUUIDPipe({ version: "4" })) checkoutId: string,
        @Body() input: V2CheckoutPayDto,
        @Req() request: CommerceRequest,
    ) {
        return ResultData.ok(await this.checkouts.pay(appKey, checkoutId, request, input));
    }

    @Post(":checkoutId/refresh")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async refresh(
        @Param("appKey") appKey: string,
        @Param("checkoutId", new ParseUUIDPipe({ version: "4" })) checkoutId: string,
        @Body() _input: SubscriptionActionDto,
        @Req() request: CommerceRequest,
    ) {
        return ResultData.ok(await this.checkouts.refresh(appKey, checkoutId, request));
    }

    @Post(":checkoutId/complete")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async complete(
        @Param("appKey") appKey: string,
        @Param("checkoutId", new ParseUUIDPipe({ version: "4" })) checkoutId: string,
        @Body() input: V2CheckoutFinishDto,
        @Req() request: CommerceRequest,
    ) {
        return ResultData.ok(await this.checkouts.finish(appKey, checkoutId, request, input, false));
    }

    @Post(":checkoutId/cancel")
    @HttpCode(200)
    @Header("Cache-Control", "private, no-store")
    async cancel(
        @Param("appKey") appKey: string,
        @Param("checkoutId", new ParseUUIDPipe({ version: "4" })) checkoutId: string,
        @Body() input: V2CheckoutFinishDto,
        @Req() request: CommerceRequest,
    ) {
        return ResultData.ok(await this.checkouts.finish(appKey, checkoutId, request, input, true));
    }
}
