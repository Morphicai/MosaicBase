import * as Sentry from "@sentry/nestjs";
import { sanitizeLogUrl } from "./shared/libs/log4js/log-sanitize";

function scrubMessagingRequest(event: { request?: { url?: string; data?: unknown; headers?: unknown; cookies?: unknown } }) {
    const request = event.request;
    if (!request?.url || !/\/(?:messaging(?:\/|$)|auth\/invitations\/|auth\/control\/admin-invitations(?:\/|$)|invite\/)/.test(request.url)) return;
    request.url = sanitizeLogUrl(request.url);
    delete request.data;
    delete request.headers;
    delete request.cookies;
}

/**
 * DSN 从环境变量来。**没配就不初始化 Sentry**——比连到一个写死在仓库里的
 * 项目更好：DSN 虽然只能写不能读，但拿到它的人可以往你的项目里灌假事件、
 * 烧掉配额，而告警一旦被噪声淹没就等于没有告警。
 *
 * 曾经这里硬编码过一个真实 DSN，且仓库有过公开期——那个 DSN 必须视为已泄露。
 * 换成读环境变量但沿用旧值等于没改；请在 Sentry 侧另建一个 key。
 */
const dsn = process.env.SENTRY_DSN;

if (dsn) {
    Sentry.init({
        dsn,
        // Setting this option to true will send default PII data to Sentry.
        // For example, automatic IP address collection on events
        enableLogs: true,
        sendDefaultPii: false,
        beforeSend(event) {
            scrubMessagingRequest(event);
            return event;
        },
        beforeSendTransaction(event) {
            scrubMessagingRequest(event);
            return event;
        },
        // Set tracesSampleRate to 1.0 to capture 100% of transactions for performance monitoring.
        // We recommend adjusting this value in production
        tracesSampleRate: process.env.NODE_ENV === "production" ? 1 : 1.0,
        // Set environment
        environment: process.env.NODE_ENV || "development",
    });
} else if (process.env.NODE_ENV === "production") {
    // 生产没接告警是要知道的，但不能因此拦住启动
    console.warn("[warn] SENTRY_DSN 未配置，生产环境无错误上报");
}
