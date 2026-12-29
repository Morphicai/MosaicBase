import { redirect } from 'next/navigation';
import { matches } from '@mosaic-base/permission';
import { dictionary } from '@/lib/dictionary';
import { requireAdmin, sessionToken } from '@/lib/session';
import { CoreError } from '@/lib/core';
import { serviceWorkspace } from '@/lib/service-management';
import { StatusPanel } from '@/components/status-panel';
import { ServicesManager } from '@/components/services-manager';
import { FederationManager } from '@/components/federation-manager';
export async function generateMetadata() { const { t } = await dictionary(); return { title: t.serviceUi.services }; }
export default async function ServicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }){
  const [{t,locale},entry]=await Promise.all([dictionary(),requireAdmin()]);if(!entry.user)return <StatusPanel t={t}/>;
  if(!entry.user.perms.some(p=>matches(p,'platform:service:read'))) {
    if (entry.user.perms.some(p=>matches(p,'platform:mf:read')))
      return <FederationManager permissions={entry.user.perms} locale={locale}/>;
    return <StatusPanel t={t} kind="forbidden"/>;
  }
  try{const { app } = await searchParams;const data=await serviceWorkspace((await sessionToken())!, entry.user.perms.some(p=>matches(p,'platform:mf:read')));return <ServicesManager initial={data} key={typeof app === "string" ? app : undefined} selectedKey={typeof app === "string" ? app : undefined} canWrite={entry.user.perms.some(p=>matches(p,'platform:service:write'))} canApproveEsmApp={entry.user.type === 0} mfPermissions={entry.user.perms} locale={locale}/>;}
  catch(e){if(e instanceof CoreError&&e.kind==='unauthenticated')redirect('/login');return <StatusPanel t={t} kind={e instanceof CoreError&&e.kind==='forbidden'?'forbidden':'unavailable'} retry="/services"/>;}
}
