import fs from 'node:fs';
const template=fs.readFileSync(new URL('../app/methodology.inc.html',import.meta.url),'utf8');
const catalog=JSON.parse(fs.readFileSync(new URL('../public/data/catalog.json',import.meta.url),'utf8'));
const fmt=n=>n.toLocaleString('en-GB');
const fields={papers:fmt(catalog.n),shared:fmt(catalog.nem),tagged:fmt(catalog.tagged),
  variance:(catalog.jointVariance*100).toFixed(1),date:new Intl.DateTimeFormat('en-GB',{dateStyle:'long',timeZone:'UTC'}).format(new Date(catalog.date+'T00:00:00Z'))};
export const methods=template.replace(/\{\{(\w+)\}\}/g,(_,key)=>{
  if(!(key in fields))throw Error('Unknown methodology field '+key);
  return fields[key];
});
