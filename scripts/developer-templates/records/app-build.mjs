import webpack from 'webpack';
import { resolve } from 'node:path';

await new Promise((yes,no)=>{
  const compiler=webpack({context:import.meta.dirname,mode:'production',devtool:false,entry:'./browser.mjs',output:{path:resolve(import.meta.dirname,'dist/app'),filename:'app.js',publicPath:'auto',clean:true}});
  compiler.run((error,stats)=>compiler.close(closeError=>{
    if(error||closeError||stats.hasErrors())no(error||closeError||new Error(stats.toString({all:false,errors:true})));
    else yes();
  }));
});
console.log('Built the standalone application browser entry.');
