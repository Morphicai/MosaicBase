import type { Bootstrap, Shell } from '@mosaic-base/shell';
export declare const scope:'__MOSAIC_SCOPE__',capability:'__MOSAIC_CAPABILITY__',appId:string,realmKey:string,businessScope:string,apiBaseUrl:string;
export declare function serviceSecret():string;
export declare function configuration():Promise<{node:Bootstrap;browser:Bootstrap}>;
export declare function openShell(cookie?:string):Promise<{shell:Shell;node:Bootstrap;browser:Bootstrap}>;
