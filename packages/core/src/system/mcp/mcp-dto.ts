import { BadRequestException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validateOrReject } from "class-validator";

/** MCP native input must pass the same DTO validation as the management API. */
export async function validateMcpDto<T extends object>(type: new () => T, input: unknown): Promise<T> {
    const dto = plainToInstance(type, input);
    try {
        await validateOrReject(dto, { whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true });
        return dto;
    } catch (errors) {
        const issues = Array.isArray(errors) ? errors.map(error => ({
            property: error.property,
            constraints: error.constraints ? Object.values(error.constraints) : ["invalid value"],
        })) : [];
        throw new BadRequestException({ failureCode: "CONTENT_INPUT_INVALID", message: "内置内容输入不符合业务 DTO", details: { issues } });
    }
}
