// Disposable guard shared by the boundary and real-ingress probes. The query callback
// is either a bound pg query or one bound to a caller's Payload database transaction.
export class ConsistencyError extends Error {
    constructor(code, status) {
        super(code);
        this.code = code;
        this.status = status;
    }
}

export async function withPgTransaction(pool, action) {
    const client = await pool.connect();
    let discard;
    try {
        await client.query("begin");
        const result = await action(client.query.bind(client));
        await client.query("commit");
        return result;
    } catch (error) {
        try { await client.query("rollback"); } catch (rollbackError) { discard = rollbackError; }
        throw error;
    } finally {
        client.release(discard);
    }
}

export async function registerPending(query, { id, visibility, storageKey }) {
    await query("insert into consistency_media(id, visibility, storage_key) values ($1, $2, $3)", [id, visibility, storageKey]);
}

export async function markReady(query, id) {
    const { rows } = await query("update consistency_media set state = 'ready' where id = $1 and state = 'pending' returning id", [id]);
    if (!rows.length) throw new ConsistencyError("MEDIA_UPLOAD_STATE_CONFLICT", 409);
}

export async function lockPublicMedia(query, mediaId) {
    const { rows: [media] } = await query("select state, visibility from consistency_media where id = $1 for update", [mediaId]);
    if (!media) throw new ConsistencyError("MEDIA_NOT_FOUND", 404);
    if (media.state !== "ready") throw new ConsistencyError("MEDIA_NOT_READY", 409);
    if (media.visibility !== "public") throw new ConsistencyError("MEDIA_NOT_PUBLIC", 403);
}

export async function saveMediaReference(query, { mediaId, versionId }) {
    await lockPublicMedia(query, mediaId);
    await query("insert into consistency_media_refs(media_id, version_id) values ($1, $2) on conflict do nothing", [mediaId, versionId]);
}

export async function claimMediaDeletion(query, mediaId) {
    const { rows: [media] } = await query("select state from consistency_media where id = $1 for update", [mediaId]);
    if (!media) throw new ConsistencyError("MEDIA_NOT_FOUND", 404);
    if (media.state === "deleting" || media.state === "deleted") return media.state;
    if (media.state !== "ready") throw new ConsistencyError("MEDIA_NOT_READY", 409);
    const { rows } = await query("select 1 from consistency_media_refs where media_id = $1 limit 1", [mediaId]);
    if (rows.length) throw new ConsistencyError("MEDIA_REFERENCED", 409);
    await query("update consistency_media set state = 'deleting' where id = $1", [mediaId]);
    return "deleting";
}

export async function resumeMediaDeletion(pool, mediaId, removeBytes) {
    // Another checkout must see the committed marker before the provider gets called.
    const { rows: [media] } = await pool.query("select state, storage_key from consistency_media where id = $1", [mediaId]);
    if (media?.state === "deleted") return "deleted";
    if (media?.state !== "deleting") throw new ConsistencyError("MEDIA_DELETION_NOT_CONFIRMED", 409);
    try {
        // The provider removal contract is idempotent if bytes have already gone.
        await removeBytes(media.storage_key);
    } catch (error) {
        await pool.query("update consistency_media set failed_attempts = failed_attempts + 1 where id = $1 and state = 'deleting'", [mediaId]);
        throw error;
    }
    await pool.query("update consistency_media set state = 'deleted' where id = $1 and state = 'deleting'", [mediaId]);
    return "deleted";
}
