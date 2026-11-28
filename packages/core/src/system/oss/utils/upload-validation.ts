import { BadRequestException } from "@nestjs/common";

export const MAX_UPLOAD_SIZE = 10 * 1024 * 1024;
const WAVE_TYPES = new Set(["audio/wav", "audio/wave", "audio/x-wav"]);

export function inlinePublicMedia(mime: string): boolean {
    return /^image\/(png|jpeg|gif|webp)$/.test(mime) || mime === "video/mp4" || WAVE_TYPES.has(mime);
}

function matchesPublicBinary(mime: string, bytes: Buffer): boolean {
    if (WAVE_TYPES.has(mime)) {
        return bytes.length >= 44 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE";
    }
    if (mime === "video/mp4" && bytes.length >= 16 && bytes.toString("ascii", 4, 8) === "ftyp") {
        const size = bytes.readUInt32BE(0);
        if (size < 16 || size > bytes.length || size % 4 !== 0) return false;
        for (let offset = 8; offset < size; offset += 4) {
            if (offset !== 12 && /^(mp4[12]|isom|iso[2-9]|avc1)$/.test(bytes.toString("ascii", offset, offset + 4))) return true;
        }
        return false;
    }
    return mime === "application/pdf" && /^%PDF-\d\.\d[\r\n]/.test(bytes.toString("ascii", 0, 10)) &&
        /%%EOF\s*$/.test(bytes.toString("latin1", Math.max(0, bytes.length - 1024)));
}

/** Check actual signatures, not just the client-supplied MIME header. */
export function validateUpload(file: Express.Multer.File, accessType: "public" | "private", allowPublicBinary = false): void {
    if (!file?.buffer?.length || file.buffer.length > MAX_UPLOAD_SIZE || file.size !== file.buffer.length)
        throw new BadRequestException("请选择不超过 10 MB 的文件");
    if (typeof file.mimetype !== "string" || file.mimetype.length > 100 || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(file.mimetype)) throw new BadRequestException("INVALID_FILE_CONTENT_TYPE");
    if (/\.(svg|html?|js|mjs|xml)$/i.test(file.originalname) || /(?:svg|html|javascript|xml)/i.test(file.mimetype)) {
        throw new BadRequestException("不允许上传可执行 SVG、HTML 或脚本");
    }
    const b = file.buffer;
    const detected = b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "image/png"
        : b[0] === 255 && b[1] === 216 && b[2] === 255
        ? "image/jpeg"
        : ["GIF87a", "GIF89a"].includes(b.subarray(0, 6).toString())
        ? "image/gif"
        : b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP"
        ? "image/webp"
        : undefined;
    if (file.mimetype.startsWith("image/") && detected !== file.mimetype)
        throw new BadRequestException("图片格式与实际文件内容不匹配，支持 PNG、JPEG、GIF 和 WebP");
    if (accessType === "public" && !detected && !(allowPublicBinary && matchesPublicBinary(file.mimetype, b)))
        throw new BadRequestException(allowPublicBinary ? "公共媒体仅支持有效的 PNG、JPEG、GIF、WebP、MP4、WAV 和 PDF" : "公共媒体仅支持 PNG、JPEG、GIF 和 WebP 图片");
    if (detected && detected !== file.mimetype) throw new BadRequestException("请使用正确的图片格式");
}
