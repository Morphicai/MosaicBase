import webpack from 'webpack';
import { resolve } from 'node:path';
import { buildApplication } from '@mosaic-base/app-build';
import definition from './app.mosaic.mjs';

await new Promise((yes,no)=>{
  const compiler=webpack({context:import.meta.dirname,mode:'production',devtool:false,entry:'./browser.mjs',output:{path:resolve(import.meta.dirname,'dist/app'),filename:'app.js',publicPath:'auto',clean:true}});
  compiler.run((error,stats)=>compiler.close(closeError=>{
    if(error||closeError||stats.hasErrors())no(error||closeError||new Error(stats.toString({all:false,errors:true})));
    else yes();
  }));
});
await buildApplication({ root: import.meta.dirname, definition });
console.log('Built application browser entry and Mosaic discovery files.');
