export async function api<T>(
    path: string,
    options: RequestInit & { preservePage?: boolean } = {},
): Promise<T> {
    const { preservePage, ...requestOptions } = options;
    const response = await fetch("/console-api" + path, {
        ...requestOptions,
        cache: "no-store",
        headers: {
            ...(options.body instanceof FormData
                ? {}
                : { "Content-Type": "application/json" }),
            ...options.headers,
        },
    });
    const body = await response.json();
    if (response.status === 401 && path.startsWith("/core/")) {
        if (!preservePage) window.location.assign("/login?expired=1");
        throw Error("会话已过期，请重新登录");
    }
    if (!response.ok || body.code !== 200)
        throw Error(body.msg || "操作失败，请重试");
    return body.data;
}
