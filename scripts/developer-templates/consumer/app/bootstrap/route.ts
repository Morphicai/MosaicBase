import { configuration, realmKey, businessScope } from '../../runtime.mjs';
export const dynamic='force-dynamic';
export async function GET(){try{const {browser}=await configuration();return Response.json({bootstrap:browser,realmKey,businessScope},{headers:{'Cache-Control':'no-store'}});}catch{return Response.json({error:'Configuration unavailable'},{status:503});}}
