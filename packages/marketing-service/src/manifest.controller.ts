import { Controller, Get } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AllowAnonymous } from "./shared/decorators/auth.decorators";
import manifest from "./optimus-manifest.json";

/**
 * manifest 端点：平台按**固定路径**来拉，子应用暴露它就接入了。
 *
 * ## 为什么匿名
 *
 * 里面是「我有哪些资源、路由前缀是什么、探测路径在哪」——不含任何凭据，
 * 敏感度与 `/health` 同一档。要求平台带 service token 反而会让三方团队为了
 * 被拉取先申请一把凭据，而拉取模式的全部好处就是他们零凭据接入。
 *
 * ## 原样吐出，不做任何加工
 *
 * 平台会**自己**过滤平台裁决字段（trustLevel / grants / key 等）并把被忽略的
 * 项列给管理员看。子应用这边先删一遍反而有害：作者以为自己配生效了、
 * 而管理员那边也看不到「有人想声明 trustLevel」这件事。
 */
@ApiTags("服务 manifest")
@Controller()
export class ManifestController {
    @Get(".well-known/optimus-manifest")
    @ApiOperation({ summary: "子应用 manifest(平台服务目录按固定路径拉取)" })
    @AllowAnonymous("internal")
    getManifest(): object {
        return manifest;
    }
}
