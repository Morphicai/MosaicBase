import { InternalServerErrorException, NotFoundException } from "@nestjs/common";
import { GatewayExceptionFilter } from "./gateway-exception.filter";

function host(exception: unknown) {
    const body: any = {};
    const response: any = {
        headersSent: false,
        setHeader: jest.fn(),
        status: jest.fn().mockReturnThis(),
        json: jest.fn((value) => { body.value = value; }),
    };
    const request = { headers: { "x-optimus-request-id": "request-1" } };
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

    it("4xx 保留面向用户的错误，但仍透传关联标识", () => {
        const result = host(new NotFoundException("record not found"));
        expect(result.body).toEqual({ code: 404, msg: "record not found", data: { requestId: "request-1" } });
    });
});
