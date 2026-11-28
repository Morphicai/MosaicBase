import { createServer, Server } from "http";
import { serviceCheck, forEachServiceBounded } from "../service-check";

describe("registered service checks use real response streams",()=>{
    let server:Server, origin:string;
    beforeAll(async()=>{
        server=createServer((request,response)=>{
            if(request.url==='/redirect'){response.writeHead(302,{Location:'/ok'});response.end();return;}
            response.writeHead(200,{'Content-Type':'application/json'});
            if(request.url==='/invalid'){response.end('synthetic-private-upstream-body');return;}
            if(request.url==='/slow-body') {response.flushHeaders();setTimeout(()=>response.end('{"ok":true}'),500);return;}
            if(request.url==='/big') {response.end(JSON.stringify({value:'x'.repeat(1024*1024)}));return;}
            response.end('{"ok":true}');
        });
        await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
        origin='http://127.0.0.1:'+(server.address() as {port:number}).port;
    });
    afterAll(async()=>{(server as any).closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));});
    it('reads bounded JSON and refuses redirects',async()=>{
        expect((await serviceCheck(origin+'/ok',{timeoutMs:1000,json:true})).data).toEqual({ok:true});
        await expect(serviceCheck(origin+'/redirect',{timeoutMs:1000,json:true})).rejects.toThrow();
        await expect(serviceCheck(origin+'/invalid',{timeoutMs:1000,json:true})).rejects.toThrow('SERVICE_CHECK_INVALID_JSON');
    });
    it('times out a slow body even after successful headers, and enforces a maximum response size',async()=>{
        await expect(serviceCheck(origin+'/slow-body',{timeoutMs:100,json:true})).rejects.toMatchObject({name:'AbortError'});
        await expect(serviceCheck(origin+'/big',{timeoutMs:1000,json:true})).rejects.toThrow('SERVICE_CHECK_BODY_LIMIT');
    });
    it('obeys the overall parent cancellation before the individual timeout',async()=>{
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),80);
        try{await expect(serviceCheck(origin+'/slow-body',{timeoutMs:2000,json:true,signal:controller.signal})).rejects.toMatchObject({name:'AbortError'});}
        finally{clearTimeout(timer);}
    });
    it('checks at most three registered services concurrently without dropping later entries',async()=>{
        let active=0,maximum=0,completed=0;
        await forEachServiceBounded(Array.from({length:13}),async()=>{active++;maximum=Math.max(maximum,active);await new Promise(resolve=>setImmediate(resolve));active--;completed++;});
        expect(maximum).toBe(3);expect(completed).toBe(13);
    });
});
