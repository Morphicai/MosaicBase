import { getOfficialSdk } from '@mosaic-base/shell/bootstrap';
import { headers } from 'next/headers';
import type {} from '__MOSAIC_SDK_PACKAGE__';
import { openShell, realmKey, businessScope, scope, capability } from '../runtime.mjs';
import Consumer from './consumer';
export const dynamic='force-dynamic';

export default async function Page(){
  let opened:Awaited<ReturnType<typeof openShell>>|undefined;
  try{
    opened=await openShell((await headers()).get('cookie')||'');
    const auth=await getOfficialSdk(opened.shell,opened.node,'mosaic.auth');const session=await auth.getUser();
    if(session.error)throw new Error('Session verification failed');
    const user=session.data.user;
    if(!user)return <section className="card"><h1>Independent SDK consumer</h1><p>A user session is required.</p><a href={'/auth?redirect='+encodeURIComponent('/'+scope)}>Sign in</a></section>;
    const records=await opened.shell.getSdk(capability),rows=await records.list();
    return <><h1>Independent SDK consumer</h1><p className="muted">The server and browser use the selected business MF. This application has its own install and deployment.</p>
      <section id="server-records" className="card" data-user-id={user.userId}><h2>Server SDK snapshot</h2>{rows.length?rows.map(row=><article key={row.id}><h3>{row.title}</h3><p>{row.body}</p></article>):<p>No records.</p>}</section>
      <Consumer bootstrap={opened.browser} realmKey={realmKey} businessScope={businessScope}/></>;
  }catch{return <section className="card" role="alert"><h1>Capability unavailable</h1><p>Check the active release and this application's Node capability grant, then restart the application.</p><a href={'/'+scope}>Reload application</a></section>;}
  finally{await opened?.shell.dispose();}
}
