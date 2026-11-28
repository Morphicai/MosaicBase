const MAX_BODY_BYTES = 1024 * 1024;

/** The timeout covers response headers and body, including a slow JSON stream. */
export async function serviceCheck(url: string, options: { headers?: Record<string,string>; timeoutMs: number; json?: boolean; signal?: AbortSignal; verifyHeaders?: (headers: Headers) => void }): Promise<{ok:boolean;status:number;data?:unknown}> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort,options.timeoutMs);
    options.signal?.addEventListener("abort",abort,{once:true});
    if(options.signal?.aborted) abort();
    try {
        const response = await fetch(url,{headers:options.headers,signal:controller.signal,redirect:"error"});
        if(!response.ok || !options.json) {
            await response.body?.cancel();
            return {ok:response.ok,status:response.status};
        }
        try { options.verifyHeaders?.(response.headers); }
        catch (error) { controller.abort(); throw error; }
        const reader=response.body?.getReader();
        if(!reader) throw new Error("SERVICE_CHECK_EMPTY_BODY");
        const chunks:Buffer[]=[];let size=0;
        try {
            while(true) {
                const part=await reader.read();if(part.done)break;
                size+=part.value.byteLength;
                if(size>MAX_BODY_BYTES) { controller.abort();throw new Error("SERVICE_CHECK_BODY_LIMIT"); }
                chunks.push(Buffer.from(part.value));
            }
        } finally { reader.releaseLock(); }
        let data:unknown;
        try {data=JSON.parse(Buffer.concat(chunks).toString("utf8"));}
        catch {throw new Error("SERVICE_CHECK_INVALID_JSON");}
        return {ok:true,status:response.status,data};
    } finally {
        clearTimeout(timer);options.signal?.removeEventListener("abort",abort);
    }
}

export async function forEachServiceBounded<T>(values:T[], action:(value:T)=>Promise<void>, signal?:AbortSignal):Promise<void> {
    let cursor=0;
    await Promise.all(Array.from({length:Math.min(3,values.length)},async()=>{
        while(cursor<values.length&&!signal?.aborted) { const value=values[cursor++];await action(value); }
    }));
}
