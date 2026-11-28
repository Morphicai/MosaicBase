/**
 * @jest-environment <rootDir>/jest.environment.web.cjs
 */
import { NextRequest } from "next/server";
import { proxy } from "../proxy";

it.each(["/", "/blog", "/blog/article?locale=zh-CN", "/zh-CN/blog", "/docs?locale=en-US"])(
    "does not infer, redirect or rewrite a language for %s",
    async (path) => {
        const response = await proxy(new NextRequest(`http://localhost:8086${path}`, {
            headers: { "accept-language": "zh-CN", cookie: "locale=en-US" },
        }));
        expect(response.headers.get("location")).toBeNull();
        expect(response.headers.get("x-middleware-rewrite")).toBeNull();
        expect(response.headers.get("x-middleware-next")).toBe("1");
        expect(response.headers.get("x-middleware-request-x-mosaic-locale")).toBeNull();
    },
);
