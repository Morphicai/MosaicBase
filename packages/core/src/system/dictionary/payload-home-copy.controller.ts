import { Body, Controller, Delete, Get, Param, Put, Query } from "@nestjs/common";
import { PermResource } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { PayloadHomeCopy } from "./payload-home-copy";

// The existing dictionary permission still controls editor access. Only the
// selected text values are public through the existing DynamicContentSDK route.
@Controller("system/content/home-copy")
@PermResource("platform:dictionary")
export class PayloadHomeCopyController {
    constructor(private readonly copy: PayloadHomeCopy) {}

    @Get()
    async list(@Query("language") language?: string) {
        return ResultData.ok(await this.copy.list(language));
    }

    @Put(":key")
    async write(@Param("key") key: string, @Body() body: unknown, @Query("language") language?: string) {
        return ResultData.ok(await this.copy.write(key, body, language));
    }

    @Delete(":key")
    async remove(@Param("key") key: string, @Query("language") language?: string) {
        await this.copy.remove(key, language);
        return ResultData.ok();
    }
}
