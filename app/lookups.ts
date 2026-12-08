import {json,type Dataset} from './data';
import type {LanguageAudit} from './titleLanguages';

export type PaperIndex=[docId:string,title:string, pending?:number][];
type Manifest={version:number;paperCount:number;featureCount:number;papers:string;catalog:string;languages?:string};

export async function readLookup<T>(file:string):Promise<T>{
  const response=await fetch('data/lookups/'+file);
  if(!response.ok)throw Error('Could not read the local atlas index.');
  if(response.headers.get('Content-Encoding')?.toLowerCase()==='gzip')return response.json();
  const bytes=await response.arrayBuffer();
  const header=new Uint8Array(bytes,0,Math.min(2,bytes.byteLength));
  if(header[0]===0x1f&&header[1]===0x8b){
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
  }
  // A web server may have already decoded a response with Content-Encoding: gzip.
  return JSON.parse(new TextDecoder().decode(bytes));
}
export async function loadLookups(){
  const manifest=await json<Manifest>('data/lookups/manifest.json');
  if(manifest.version!==1)throw Error('Unsupported atlas lookup version.');
  const [papers,sets,languages]=await Promise.all([readLookup<PaperIndex>(manifest.papers),readLookup<Dataset[]>(manifest.catalog),
    manifest.languages ? readLookup<LanguageAudit>(manifest.languages) : undefined]);
  if(papers.length!==manifest.paperCount||sets.reduce((n,s)=>n+s.latents.length,0)!==manifest.featureCount)
    throw Error('Incomplete atlas lookup files.');
  return {papers,sets,languages};
}
export function displayTitle([id,title,pending]:PaperIndex[number]){
  return title||(pending?(id||'Looking up title…'):'Untitled record · '+id);
}
