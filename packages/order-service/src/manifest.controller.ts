import { Controller, Get } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AllowAnonymous } from "./shared/decorators/auth.decorators";
import manifest from "./mosaic-manifest.json";

/** Core reads the V2 declaration at the service's registered private origin. */
@ApiTags("服务 manifest")
@Controller()
export class ManifestController {
    @Get(".well-known/mosaic-manifest")
    @ApiOperation({ summary: "子应用 manifest(平台服务目录按固定路径拉取)" })
    @AllowAnonymous("external")
    getManifest(): object {
        return manifest;
    }
}
