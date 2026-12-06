import { Body, Controller, HttpCode, Post, Req, Res, Headers } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request, Response } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { McpService } from "./mcp.service";

/**
 * MCP Server 端点（Streamable HTTP transport）。
 *
 * POST /mcp：MCP 协议请求（tools/list、tools/call）。
 * Bearer token 校验：OAuth access_token（类型 + audience + grant + credentialVersion）。
 */
@ApiTags("MCP")
@Controller("mcp")
export class McpController {
    constructor(private readonly mcp: McpService) {}

    /** MCP 端点（Streamable HTTP transport）。 */
    @Post()
    @HttpCode(200)
    @AnonymousAuth("external")
    @ApiOperation({ summary: "MCP 端点（tools/list、tools/call）" })
    async handle(
        @Body() body: { jsonrpc: string; id: string | number; method: string; params?: Record<string, unknown> },
        @Headers("authorization") authorization: string | undefined,
        @Req() req: Request,
        @Res() res: Response,
    ) {
        const accessToken = authorization?.replace(/^Bearer\s+/i, "");
        if (!accessToken) {
            res.status(401).json({ jsonrpc: "2.0", id: body.id, error: { code: -32001, message: "invalid_token" } });
            return;
        }

        try {
            const { method, params, id } = body;

            if (method === "tools/list") {
                const tools = await this.mcp.listTools(accessToken);
                res.json({
                    jsonrpc: "2.0",
                    id,
                    result: { tools },
                });
                return;
            }

            if (method === "tools/call") {
                const { name, arguments: args } = params as { name: string; arguments: Record<string, unknown> };
                const result = await this.mcp.callTool(accessToken, name, args);
                res.json({
                    jsonrpc: "2.0",
                    id,
                    result: { content: [{ type: "text", text: JSON.stringify(result) }] },
                });
                return;
            }

            res.status(400).json({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "method_not_found" } });
        } catch (error) {
            res.status(500).json({
                jsonrpc: "2.0",
                id: body.id,
                error: { code: -32000, message: (error as Error).message },
            });
        }
    }
}
