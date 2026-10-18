import { extractClientToken as extractToken, PlatformClient } from "@mosaic-base/platform-client";

const OPTIMUS_API_URL = (process.env.OPTIMUS_API_URL || "http://localhost:8084/api").replace(/\/$/, "");
const platformClient = new PlatformClient({ baseUrl: OPTIMUS_API_URL });

/** 从请求里拿发起者自己的 clientAccessToken(header 优先,其次 cookie),转发给下面两个函数用 */
export function extractClientToken(req: any): string | undefined {
    return extractToken(req);
}

export async function uploadFileViaOptimusApi(
    file: { buffer: Buffer; mimetype: string; originalname: string },
    token: string,
): Promise<{ url: string }> {
    const uploaded = await platformClient.uploadFile(file, { token });
    return { url: uploaded.contentUrl };
}

export async function shortenViaOptimusApi(
    target: Record<string, any> | string,
    remark: string | undefined,
    token: string,
): Promise<{ token: string; url: string }> {
    return platformClient.createShortLink({ target, remark, token });
}
