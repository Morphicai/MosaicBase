import sharp from "sharp";
import { jpegThumbnail } from "./jpeg-thumbnail";

describe("cloud JPEG thumbnail processing", () => {
    let source: Buffer;
    beforeAll(async () => {
        source = await sharp({ create: { width: 2, height: 3, channels: 3, background: "#3366ff" } }).png().toBuffer();
    });
    it("produces real default and requested JPEG dimensions from actual PNG bytes", async () => {
        const defaults = await sharp(await jpegThumbnail(source)).metadata();
        expect(defaults).toMatchObject({ format: "jpeg", width: 200, height: 200 });
        const custom = await sharp(await jpegThumbnail(source, { width: 40, height: 30, quality: 70 })).metadata();
        expect(custom).toMatchObject({ format: "jpeg", width: 40, height: 30 });
    });
    it("rejects filesystem/URL strings and unbounded output before decoding", async () => {
        await expect(jpegThumbnail("/private/input.png" as any)).rejects.toThrow("Invalid thumbnail options");
        for (const options of [{ width: 1000000 }, { height: -1 }, { quality: 101 }, { width: NaN }])
            await expect(jpegThumbnail(source, options)).rejects.toThrow("Invalid thumbnail options");
    });
    it("rejects malformed image bytes rather than fabricating a thumbnail", async () => {
        await expect(jpegThumbnail(Buffer.from("not an image"))).rejects.toThrow();
    });
});
