import { All, Controller, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { McpService } from "./mcp.service";

/** MCP SDK Streamable HTTP transport endpoint. Bearer auth runs before body parsing. */
@ApiTags("MCP")
@Controller("mcp")
export class McpController {
    constructor(private readonly mcp: McpService) {}

    @All()
    @AnonymousAuth("external")
    @ApiOperation({ summary: "MCP Streamable HTTP transport" })
    async handle(@Req() req: Request, @Res() res: Response): Promise<void> {
        await this.mcp.handleRequest(req, res);
    }
}
