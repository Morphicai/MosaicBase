import { createHash } from "node:crypto";
import { BRAND_MARK, BRAND_NAME } from "@mosaic-base/brand";

const brandMark = `<svg aria-hidden="true" width="36" height="36" viewBox="${BRAND_MARK.viewBox}" fill="${BRAND_MARK.primary}">`
    + BRAND_MARK.paths.map(path => `<path d="${path}"/>`).join("") + "</svg>";

// Match the Admin entry layout and shadcn palette for this standalone protected response.
const stylesheet = `
:root {
    color-scheme: light;
    --radius: .625rem;
    font-family: Arial, "PingFang SC", "Microsoft YaHei", sans-serif;
    --background: light-dark(oklch(1 0 0), oklch(.145 0 0));
    --foreground: light-dark(oklch(.145 0 0), oklch(.985 0 0));
    --card: light-dark(oklch(1 0 0), oklch(.205 0 0));
    --primary: light-dark(oklch(.205 0 0), oklch(.922 0 0));
    --primary-foreground: light-dark(oklch(.985 0 0), oklch(.205 0 0));
    --muted: light-dark(oklch(.97 0 0), oklch(.269 0 0));
    --muted-foreground: light-dark(oklch(.556 0 0), oklch(.708 0 0));
    --border: light-dark(oklch(.922 0 0), oklch(1 0 0 / 10%));
    --input: light-dark(oklch(.922 0 0), oklch(1 0 0 / 15%));
    --input-background: light-dark(transparent, oklch(1 0 0 / 4.5%));
    --ring: light-dark(oklch(.708 0 0), oklch(.556 0 0));
}
@media (prefers-color-scheme: dark) {
    :root[data-theme="system"] { color-scheme: dark; }
}
:root[data-theme="dark"] { color-scheme: dark; }
* { box-sizing: border-box; }
body {
    margin: 0;
    min-height: 100svh;
    background: color-mix(in oklab, var(--muted) 30%, var(--background));
    color: var(--foreground);
    font-size: .875rem;
    line-height: 1.5;
}
.site-header {
    background: var(--background);
    border-bottom: 1px solid var(--border);
    padding: 1rem 1.25rem;
}
.brand { display: flex; align-items: center; gap: .625rem; margin: 0; font-size: 1.125rem; font-weight: 600; letter-spacing: -.025em; }
.brand svg { flex-shrink: 0; }
main { max-width: 32rem; margin-inline: auto; padding: 2.5rem 1.25rem; }
@media (min-width: 640px) {
    .site-header { padding-inline: 2.5rem; }
    main { padding-block: 4rem; }
}
.card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: calc(var(--radius) + 4px);
    padding: 1.5rem;
    box-shadow: 0 1px 3px rgb(0 0 0 / 10%), 0 1px 2px rgb(0 0 0 / 6%);
}
h1 { margin: 0; font-size: 1.5rem; line-height: 1.33; font-weight: 600; }
.intro { margin: .5rem 0 1.5rem; color: var(--muted-foreground); }
label { display: block; margin-bottom: .5rem; font-weight: 500; }
input[type=password] {
    display: block;
    width: 100%;
    min-height: 2.25rem;
    border: 1px solid var(--input);
    border-radius: calc(var(--radius) - 2px);
    padding: .25rem .75rem;
    background: var(--input-background, transparent);
    color: var(--foreground);
    font: inherit;
    font-size: 1rem;
    touch-action: manipulation;
}
@media (min-width: 768px) { input[type=password] { font-size: .875rem; } }
input::placeholder { color: var(--muted-foreground); opacity: 1; }
:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.hint { margin: .5rem 0 0; color: var(--muted-foreground); }
button {
    display: block;
    width: 100%;
    min-height: 2.25rem;
    margin-top: 1rem;
    padding: .5rem 1rem;
    border: 1px solid transparent;
    border-radius: calc(var(--radius) - 2px);
    background: var(--primary);
    color: var(--primary-foreground);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
    touch-action: manipulation;
}
button:hover { background: color-mix(in oklab, var(--primary) 90%, var(--card)); }
.notice { margin: 1rem 0 0; color: var(--muted-foreground); }
@media (forced-colors: active) { button { border-color: ButtonText; } }
`;

const styleHash = createHash("sha256").update(stylesheet).digest("base64");
export const enrollmentFormCsp = `default-src 'none'; style-src 'sha256-${styleHash}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;

const messages = {
    "zh-CN": {
        applicationTitle: "登记应用密钥",
        applicationIntro: "为本次请求中的应用环境填写密钥。",
        applicationLabel: "密钥值",
        applicationHint: "请填写该环境使用的密钥。",
        applicationSubmit: "保存密钥",
        applicationNotice: "密钥将加密保存。返回原操作后可查询登记状态。",
        coolifyTitle: "连接 Coolify",
        coolifyIntro: "首次连接这个部署目标时，登记一个 Coolify API 令牌。之后发布应用时可以复用该目标。",
        coolifyLabel: "Coolify API 令牌",
        coolifyHint: "在 Coolify 的 Keys & Tokens 页面创建 API 令牌，然后粘贴到这里。",
        tokenTitle: "登记访问令牌",
        tokenIntro: "此服务需要访问令牌才能验证连接。",
        tokenLabel: "访问令牌",
        tokenHint: "使用为此连接签发的令牌。",
        placeholder: "粘贴令牌",
        submit: "安全保存令牌",
        notice: "令牌通过一次性表单提交并加密存储。保存后，回到原接入流程继续验证。",
    },
    "en-US": {
        applicationTitle: "Register an application secret",
        applicationIntro: "Enter the secret for the application environment in this request.",
        applicationLabel: "Secret value",
        applicationHint: "Use the secret intended for this environment.",
        applicationSubmit: "Save secret",
        applicationNotice: "Mosaic stores the secret encrypted. Return to your original workflow to check enrollment status.",
        coolifyTitle: "Connect Coolify",
        coolifyIntro: "Save a Coolify API token when you connect this deployment target. You can reuse the target for future deployments.",
        coolifyLabel: "Coolify API token",
        coolifyHint: "Create an API token in Coolify under Keys & Tokens, then paste it here.",
        tokenTitle: "Register an access token",
        tokenIntro: "This service requires an access token to verify the connection.",
        tokenLabel: "Access token",
        tokenHint: "Use a token issued for this connection.",
        placeholder: "Paste token",
        submit: "Save token securely",
        notice: "Mosaic stores the token encrypted. After submitting this one-time form, return to setup to verify the connection.",
    },
};

export function renderSecretEnrollmentForm(csrfToken: string, driverKey: string | null, acceptLanguage?: string, themePreference?: string, application = false): string {
    const locale = acceptLanguage?.split(",")[0].trim().toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
    const theme = themePreference === "light" || themePreference === "dark" ? themePreference : "system";
    const t = messages[locale];
    const coolify = driverKey === "coolify-api";
    const title = application ? t.applicationTitle : coolify ? t.coolifyTitle : t.tokenTitle;
    const label = application ? t.applicationLabel : coolify ? t.coolifyLabel : t.tokenLabel;
    return `<!doctype html>
<html lang="${locale}" data-theme="${theme}">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title} | ${BRAND_NAME}</title>
    <style>${stylesheet}</style>
</head>
<body>
    <header class="site-header"><p class="brand">${brandMark}${BRAND_NAME}</p></header>
    <main>
        <section class="card" aria-labelledby="enrollment-title">
            <h1 id="enrollment-title">${title}</h1>
            <p class="intro">${application ? t.applicationIntro : coolify ? t.coolifyIntro : t.tokenIntro}</p>
            <form method="post" autocomplete="off">
                <input type="hidden" name="csrfToken" value="${escapeHtml(csrfToken)}">
                <label for="credential">${label}</label>
                <input id="credential" type="password" name="credential" required maxlength="8192"
                    autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="credential-hint"${application ? "" : ` placeholder="${t.placeholder}"`}>
                <p class="hint" id="credential-hint">${application ? t.applicationHint : coolify ? t.coolifyHint : t.tokenHint}</p>
                <button type="submit">${application ? t.applicationSubmit : t.submit}</button>
            </form>
            <p class="notice">${application ? t.applicationNotice : t.notice}</p>
        </section>
    </main>
</body>
</html>`;
}

function escapeHtml(value: string): string {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
