import { readFileSync } from 'node:fs';
import { MosaicServerSdk } from '@mosaic-base/server-sdk';
import { bindRegistryPair, officialCapability, startShell } from '@mosaic-base/shell/bootstrap';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
export const scope='__MOSAIC_SCOPE__',capability='__MOSAIC_CAPABILITY__';
export const appId=process.env.__MOSAIC_PREFIX___SERVICE_KEY||'__MOSAIC_KEY__';
export const realmKey=process.env.__MOSAIC_PREFIX___AUTH_REALM||'default-client';
export const businessScope=process.env.__MOSAIC_PREFIX___BUSINESS_SCOPE||'__MOSAIC_BUSINESS_SCOPE__';
export const apiBaseUrl=process.env.__MOSAIC_PREFIX___API_URL||'http://localhost:8084/api';
export function serviceSecret(){const file=process.env.__MOSAIC_PREFIX___IDENTITY_SECRET_FILE;const secret=process.env.__MOSAIC_PREFIX___IDENTITY_SECRET||(file?readFileSync(file,'utf8').trim():'');if(!secret)throw new Error('Configure this consumer service dedicated identity through its protected environment.');return secret;}
const mfCredential=process.env.__MOSAIC_PREFIX___MF_CREDENTIAL;
const loader=createNodeModuleLoader({privateAssets:mfCredential?{origin:apiBaseUrl,credential:mfCredential}:undefined});
let selected;
export function configuration(){return selected??=Promise.resolve().then(()=>new MosaicServerSdk({baseUrl:apiBaseUrl,serviceKey:appId,serviceIdentitySecret:serviceSecret(),cacheTtlMs:0}).getRegistrySnapshot(mfCredential, { format: 3 })).then(snapshot=>bindRegistryPair(snapshot,appId)).catch(error=>{selected=undefined;throw error;});}
export async function openShell(cookie=''){
  const config=await configuration();
  const authKey=officialCapability(config.node, "mosaic.auth");
  const shell=await startShell({bootstrap:config.node,loader,host:{apiBaseUrl,httpPolicies:{[authKey]:{headers:cookie?{Cookie:cookie}:{}},[capability]:{headers:cookie?{Cookie:cookie}:{}}},capabilityOptions:{[authKey]:{realmKey},[capability]:{scope:businessScope}}}});
  return {shell,node:config.node,browser:config.browser};
}
