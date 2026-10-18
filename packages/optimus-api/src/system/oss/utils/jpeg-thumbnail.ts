import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
export interface ThumbnailOptions { width?: number; height?: number; quality?: number; }

/** Prepare the complete derived object before any remote write. */
export async function jpegThumbnail(input: Buffer, options: ThumbnailOptions = {}): Promise<Buffer> {
    const { width = 200, height = 200, quality = 80 } = options;
    if (!Buffer.isBuffer(input) || !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || height < 1 || width > 4096 || height > 4096 ||
        !Number.isInteger(quality) || quality < 1 || quality > 100)
        throw new BadRequestException("Invalid thumbnail options");
    // Load only when needed, preserving adapters' failure handling without a native module.
    let sharp: typeof import("sharp").default;
    try { sharp = require("sharp"); }
    catch { throw new ServiceUnavailableException("IMAGE_PROCESSOR_UNAVAILABLE"); }
    try { return await sharp(input).resize(width, height, { fit: "fill" }).jpeg({ quality }).toBuffer(); }
    catch { throw new BadRequestException("INVALID_IMAGE_CONTENT"); }
}
