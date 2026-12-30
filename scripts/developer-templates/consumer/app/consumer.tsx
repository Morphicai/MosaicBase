'use client';
import { useEffect, useRef, useState } from 'react';
import { createModuleLoader, officialCapability, officialModule, startShell } from '@mosaic-base/shell/bootstrap';
import type { Bootstrap } from '@mosaic-base/shell';
import type { createAuthShellHost } from '@mosaic-base/auth-sdk';
import type { RecordItem, RecordsSdk } from '__MOSAIC_SDK_PACKAGE__';
const capability='__MOSAIC_CAPABILITY__' as const;
export default function Consumer({bootstrap,realmKey,businessScope}:{bootstrap:Bootstrap;realmKey:string;businessScope:string}){
  const [rows,setRows]=useState<RecordItem[]|null>(null),[error,setError]=useState(false),[pending,setPending]=useState(true);
  const active=useRef<{sdk:RecordsSdk;generation:number}|null>(null),generation=useRef(0);
  useEffect(()=>{
    const loader=createModuleLoader({target:'browser'});let host:ReturnType<typeof createAuthShellHost>|undefined,closed=false;
    const clear=()=>{if(closed)return;generation.current++;active.current=null;setRows(null);setPending(true);const server=document.getElementById('server-records');if(server)server.hidden=true;};clear();
    void(async()=>{
      const authKey=officialCapability(bootstrap, "mosaic.auth");
      const definition=officialModule(bootstrap, "mosaic.auth");
      if(!definition?.enabled)throw new Error('Auth unavailable');
      const auth=await loader.load(definition) as {createAuthShellHost:typeof createAuthShellHost};
      if(closed)return;
      host=auth.createAuthShellHost({realmKey,authCapability:authKey,start:subject=>startShell({bootstrap,loader,host:{apiBaseUrl:'/api',subject,...(officialModule(bootstrap,"mosaic.storage")?.enabled?{storageArea:localStorage}:{}),httpPolicies:{[authKey]:{credentials:'same-origin'},[capability]:{credentials:'same-origin'}},capabilityOptions:{[authKey]:{realmKey},[capability]:{scope:businessScope}}}}),onPending:clear,onError:()=>{if(closed)return;clear();setPending(false);setError(true);},onReady:async(shell,client)=>{
        if(closed)return;const current=++generation.current;
        if(client.getState().status!=='authenticated'){clear();setPending(false);setError(true);return;}
        try{const sdk=await shell.getSdk(capability),values=await sdk.list();if(closed||current!==generation.current)return;active.current={sdk,generation:current};setRows(values);setError(false);setPending(false);}catch{if(!closed&&current===generation.current){setPending(false);setError(true);}}
      }});if(!host)throw new Error('Missing Auth host');await host.start();if(closed)await host.dispose();
    })().catch(()=>{if(!closed){setError(true);setPending(false);}});
    return()=>{closed=true;generation.current++;active.current=null;void host?.dispose();};
  },[bootstrap,realmKey,businessScope]);
  async function refresh(){const current=active.current;if(!current||pending)return;setPending(true);setError(false);try{const next=await current.sdk.list();if(current!==active.current||current.generation!==generation.current)return;setRows(next);}catch{if(current===active.current&&current.generation===generation.current)setError(true);}finally{if(current===active.current)setPending(false);}}
  return <section className="card" aria-label="Browser SDK consumer"><h2>Browser SDK</h2>{error?<p role="alert">Capability or session unavailable. Reload after restoring the service or signing in.</p>:pending?<p role="status">Loading current user records…</p>:rows?.length?rows.map(row=><article key={row.id}><h3>{row.title}</h3><p>{row.body}</p></article>):<p>No records.</p>}<div className="actions"><button disabled={pending||!active.current} onClick={refresh}>Refresh records</button><a href="/__MOSAIC_SCOPE__">Reload application</a></div></section>;
}
