import fs from 'node:fs';
import path from 'node:path';
import {defineConfig} from 'vite';
import {methods} from './scripts/render_methods.mjs';

export default defineConfig({
  base:'./',
  plugins:[{name:'atlas-methodology',
    configResolved(config){
      if(config.command!=='build')return;
      const dir=path.join(config.publicDir,'data','lookups');
      if(!fs.existsSync(path.join(dir,'manifest.json')))
        throw Error('The paper and feature indexes are still missing. Finish the local index before rebuilding.');
      const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
      for(const file of [manifest.papers,manifest.catalog]){
        if(!fs.existsSync(path.join(dir,file)))throw Error('Missing local lookup asset '+file);
      }
    },
    resolveId(id){if(id==='virtual:atlas-methodology')return '\0'+id},
    load(id){if(id==='\0virtual:atlas-methodology')return 'export default '+JSON.stringify(methods)},
    transformIndexHtml(html){return html.replace('<!-- ATLAS_METHODS -->',()=>methods)}
  }],
  build:{rollupOptions:{input:{atlas:'index.html',methodology:'methodology.html'}}}
});
