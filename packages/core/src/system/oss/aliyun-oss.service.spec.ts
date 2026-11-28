import { Readable } from "stream";
import OSS from "ali-oss";
import { AliyunOssService } from "./aliyun-oss.service";
import { streamBytes } from "./test-helpers/storage-fixture";

const entries = new Map<string, Buffer>();
const buckets: string[] = [];
jest.mock("ali-oss", () => ({ __esModule: true, default: jest.fn().mockImplementation((options: any) => {
    buckets.push(options.bucket);
    return {
        put: async (key: string, bytes: Buffer) => entries.set(options.bucket + "/" + key, bytes),
        head: async (key: string) => ({ res: { headers: { "content-length": entries.get(options.bucket + "/" + key)?.length, "content-type": "image/png" } } }),
        getStream: async (key: string) => ({ stream: Readable.from(entries.get(options.bucket + "/" + key)) }),
        delete: async (key: string) => entries.delete(options.bucket + "/" + key),
        signatureUrl: (key: string) => `https://example.invalid/${options.bucket}/${key}`,
    };
}) }));

it("addresses Aliyun original and thumbnail buckets explicitly without creating buckets", async () => {
    const service = new AliyunOssService({ bucket: "a", thumbnailBucket: "b", region: "oss-cn-beijing", prefix: "" }, { accessKeyId: "synthetic", secretAccessKey: "synthetic" });
    const original = { objectKey: "same-key", locationKind: "original" as const }, thumbnail = { objectKey: "same-key", locationKind: "thumbnail" as const };
    await service.put({ ...original, bytes: Buffer.from("a"), contentType: "image/png" });
    await service.put({ ...thumbnail, bytes: Buffer.from("bb"), contentType: "image/png" });
    expect((await service.head(thumbnail)).size).toBe(2);
    expect(await streamBytes({ stream: await service.getStream(thumbnail) })).toEqual(Buffer.from("bb"));
    expect(await service.presignGet(thumbnail, 60)).toBe("https://example.invalid/b/same-key");
    await service.delete(thumbnail);
    expect(entries.has("a/same-key")).toBe(true);
    expect(entries.has("b/same-key")).toBe(false);
    expect(buckets).toEqual(["a", "b"]);
});
