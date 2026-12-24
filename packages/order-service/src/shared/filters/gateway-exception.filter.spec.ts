import { InternalServerErrorException, NotFoundException } from "@nestjs/common";
import { createRequire } from "node:module";
import { CategoryReferencesConflict, ProductFieldValidationError } from "../../business/commerce/commerce-category-error";
import { GatewayExceptionFilter } from "./gateway-exception.filter";

function host(exception: unknown) {
    const body: any = {};
    const response: any = {
        headersSent: false,
        setHeader: jest.fn(),
        status: jest.fn().mockReturnThis(),
        json: jest.fn((value) => { body.value = value; }),
    };
    const request = { headers: { "x-mosaic-request-id": "request-1" } };
    new GatewayExceptionFilter().catch(exception, {
        switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }),
    } as any);
    return { body: body.value, response };
}

describe("GatewayExceptionFilter", () => {
    it("5xx 返回统一的安全消息和 requestId", () => {
        const result = host(new InternalServerErrorException("mysql://internal-host/password"));
        expect(result.body).toEqual({ code: 500, msg: "业务服务暂时不可用", data: { requestId: "request-1" } });
        expect(JSON.stringify(result.body)).not.toContain("internal-host");
    });

    it("returns only the category and product codes for a category reference conflict", () => {
        const result = host(new CategoryReferencesConflict("passes", ["test-product"]));
        expect(result.body).toEqual({ code: 409, msg: "Product category still has references",
            data: { requestId: "request-1", categoryKey: "passes", productCodes: ["test-product"] } });
    });

    it("returns the field address for product validation errors", () => {
        const message = "Invalid or unavailable category field notice";
        const shared = host(new ProductFieldValidationError(message, "notice"));
        const localized = host(new ProductFieldValidationError(message, "notice", "zh-CN"));
        expect(shared.body).toEqual({ code: 400, msg: message, data: { requestId: "request-1", field: "notice" } });
        expect(localized.body).toEqual({ code: 400, msg: message, data: { requestId: "request-1", field: "notice", locale: "zh-CN" } });
    });

    it("4xx 保留面向用户的错误，但仍透传关联标识", () => {
        const result = host(new NotFoundException("record not found"));
        expect(result.body).toEqual({ code: 404, msg: "record not found", data: { requestId: "request-1" } });
    });

    it("preserves authentication errors from the shared guard's Nest runtime", () => {
        const guardRequire = createRequire(require.resolve("@mosaic-base/service-auth-guard"));
        const { UnauthorizedException } = guardRequire("@nestjs/common") as typeof import("@nestjs/common");
        const result = host(new UnauthorizedException("Sign in to continue"));
        expect(result.response.status).toHaveBeenCalledWith(401);
        expect(result.body).toEqual({ code: 401, msg: "Sign in to continue", data: { requestId: "request-1" } });
    });
});
