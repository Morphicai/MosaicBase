/** Classification only; an anon JWT here never proves a user's identity. */
export function assertSupabasePublicKey(value: unknown): asserts value is string {
    if (typeof value !== 'string' || value.length > 8192) throw new Error('请填写有效的 Supabase 公共客户端 Key');
    if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) return;
    try {
        const parts = value.split('.');
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
        if (parts.length === 3 && parts.every(part => /^[A-Za-z0-9_-]+$/.test(part)) && payload.role === 'anon') return;
    } catch { /* Do not include input or decoded claims in errors. */ }
    throw new Error('请使用 Publishable Key 或 anon 公共 Key，不能使用 service_role、Secret 或 Signing Secret');
}
