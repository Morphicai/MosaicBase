import { redirect } from 'next/navigation';
import { matches } from '@mosaic-base/permission';
import { dictionary } from '@/lib/dictionary';
import { requireAdmin, sessionToken } from '@/lib/session';
import { CoreError } from '@/lib/core';
import { serviceWorkspace } from '@/lib/service-management';
import { StatusPanel } from '@/components/status-panel';
import { ServicesManager } from '@/components/services-manager';
export async function generateMetadata() { const { t } = await dictionary(); return { title: t.serviceUi.services }; }
export default async function ServicesPage(){
  const [{t,locale},entry]=await Promise.all([dictionary(),requireAdmin()]);if(!entry.user)return <StatusPanel t={t}/>;
  if(!entry.user.perms.some(p=>matches(p,'platform:service:read')))return <StatusPanel t={t} kind="forbidden"/>;
  try{const data=await serviceWorkspace((await sessionToken())!);return <ServicesManager initial={data} canWrite={entry.user.perms.some(p=>matches(p,'platform:service:write'))} locale={locale}/>;}
  catch(e){if(e instanceof CoreError&&e.kind==='unauthenticated')redirect('/login');return <StatusPanel t={t} kind={e instanceof CoreError&&e.kind==='forbidden'?'forbidden':'unavailable'} retry="/services"/>;}
}
