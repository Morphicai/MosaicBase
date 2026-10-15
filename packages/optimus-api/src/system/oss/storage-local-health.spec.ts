import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ConfigService } from '@nestjs/config';
import { LocalStorageService } from './local-storage.service';
import { StorageConfigService } from './storage-config.service';
import { StorageFactory } from './factory/storage.factory';

describe('default local storage health',()=>{
 it('reports real directory availability and recovers without replacing the storage instance',async()=>{
  const root=mkdtempSync(join(tmpdir(),'mosaic-storage-health-'));const previous=process.env.STORAGE_DATA_DIR;process.env.STORAGE_DATA_DIR=root;
  try{
   const local=new LocalStorageService();const factory={create:()=>local,getStorageProvider:()=> 'local'} as unknown as StorageFactory;
   const service=new StorageConfigService({} as ConfigService,factory);await service.initializeStorage();
   expect((await service.healthCheck()).healthy).toBe(true);rmSync(root,{recursive:true});expect((await service.healthCheck()).healthy).toBe(false);
   mkdirSync(root);expect((await service.healthCheck()).healthy).toBe(true);expect(service.getStorageService()).toBe(local);
  }finally{rmSync(root,{recursive:true,force:true});if(previous===undefined)delete process.env.STORAGE_DATA_DIR;else process.env.STORAGE_DATA_DIR=previous;}
 });
});
