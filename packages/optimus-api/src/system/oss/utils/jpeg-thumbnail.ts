import { BadRequestException } from "@nestjs/common";
import { UploadOptions } from "../interfaces/storage.interface";

/** Cloud adapters retain their existing stretched JPEG thumbnail contract. */
export async function jpegThumbnail(input: Buffer, options: UploadOptions["thumbnailOptions"] = {}): Promise<Buffer> {
    const { width = 200, height = 200, quality = 80 } = options;
    if (!Buffer.isBuffer(input) || !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || height < 1 || width > 4096 || height > 4096 ||
        !Number.isInteger(quality) || quality < 1 || quality > 100)
        throw new BadRequestException("Invalid thumbnail options");
    // Load only when needed, preserving adapters' failure handling without a native module.
    const sharp: typeof import("sharp").default = require("sharp");
    return sharp(input).resize(width, height, { fit: "fill" }).jpeg({ quality }).toBuffer();
}
