import { cmsText, resolvePortalText } from "../cms-text";
import { uiText } from "../ui-text";
import { createOptimusClient } from "@mosaic-base/client-sdk";
jest.mock("@mosaic-base/client-sdk", () => ({
    BaseHttpService: jest.fn(),
    createOptimusClient: jest.fn(() => ({ i18n: { load: jest.fn() } })),
}));
const reader = () =>
    (createOptimusClient as unknown as jest.Mock).mock.results[0].value.i18n;
it("Portal uses relative keys and the requested locale", async () => {
    reader().load.mockResolvedValue({
        "blog.searchPlaceholder": "CMS English",
    });
    expect(
        resolvePortalText(await cmsText("en-US"), uiText("en-US"))
            .searchPlaceholder,
    ).toBe("CMS English");
    expect(reader().load).toHaveBeenCalledWith("portal", "en-US");
});
it("unknown target languages are preserved", async () => {
    reader().load.mockResolvedValue({});
    await cmsText("ja-JP");
    expect(reader().load).toHaveBeenCalledWith("portal", "ja-JP");
});
it("failures preserve built-in text", async () => {
    reader().load.mockRejectedValue(new Error("offline"));
    expect(
        resolvePortalText(await cmsText("en-US"), uiText("en-US"))
            .searchPlaceholder,
    ).toBe(uiText("en-US").searchPlaceholder);
});
it.each(["http://gateway.test", "http://gateway.test/api/"])(
    "public SSR client accepts %s without identity or completed-message caching",
    (endpoint) => {
        const previous = process.env.OPTIMUS_GATEWAY_URL;
        process.env.OPTIMUS_GATEWAY_URL = endpoint;
        try {
            jest.isolateModules(() => {
                const sdk = require("@mosaic-base/client-sdk");
                require("../cms-text");
                expect(sdk.BaseHttpService).toHaveBeenCalledWith(
                    expect.objectContaining({
                        baseURL: "http://gateway.test/api",
                        withCredentials: false,
                    }),
                );
                expect(sdk.createOptimusClient).toHaveBeenCalledWith(
                    expect.objectContaining({ i18n: { cacheTtlMs: 0 } }),
                );
            });
        } finally {
            if (previous === undefined) delete process.env.OPTIMUS_GATEWAY_URL;
            else process.env.OPTIMUS_GATEWAY_URL = previous;
        }
    },
);
