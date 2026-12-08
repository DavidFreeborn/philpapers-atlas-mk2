import {termsFor,titleReference} from './titleTerms';
import {json,rankedExamples,type Dataset,type Feature,type FeatureDetail} from './data';
import {readLookup} from './lookups';

export type FeatureInfo={detail:FeatureDetail;name:string;terms:string[];available:number;mapped:number;language?:Feature['language']};
const provisional=new Map<string,FeatureInfo>();
const shards=new Map<string,Promise<Record<string,FeatureDetail>>>();
export function featureName(item:Feature){
  const name=item.terms.length?item.terms.join(' · '):item.chunk<0?(item.label||'Feature #'+item.id):item.exampleTitle?'Example · '+item.exampleTitle:'Feature #'+item.id;
  return name+(item.language?.suffix??'');
}
export function scoresFor(detail:FeatureDetail,count:number,n:number){
  const scores=new Map<number,number>();
  for(const ex of rankedExamples(detail,count)){
    if(Number.isInteger(ex.row)&&ex.row>=0&&ex.row<n&&!scores.has(ex.row))scores.set(ex.row,ex.act);
  }
  return scores;
}
export async function loadFeature(ds:Dataset,id:number):Promise<FeatureInfo>{
  const item=ds.latents.find(f=>f.id===id);
  if(!item)throw Error('Unknown feature in '+ds.name);
  if(item.chunk<0){
    const key=ds.name+'/'+id,cached=provisional.get(key);if(cached)return cached;
    const [detail,ref]=await Promise.all([json<FeatureDetail>('api/latents/'+ds.name+'/'+id),titleReference()]);
    if(detail.id!==id||detail.dataset!==ds.name||detail.top.length!==detail.emb_rows.length)throw Error('Feature identity mismatch.');
    const titles=[...new Set(detail.top.map(ex=>ex.t?.trim()).filter(Boolean))];
    const terms=termsFor(titles,ref,true), available=detail.top.filter(ex=>Number.isFinite(ex.act)).length;
    const mapped=new Set(detail.emb_rows.filter((row,i)=>Number.isInteger(row)&&row>=0&&Number.isFinite(detail.top[i].act))).size;
    item.terms=terms;item.available=available;item.mapped=mapped;
    const info={detail,terms,name:featureName(item),available,mapped};
    if(provisional.size>=128)provisional.delete(provisional.keys().next().value!);
    provisional.set(key,info);return info;
  }
  const file=ds.chunks[item.chunk];
  let request=shards.get(file);
  if(!request){
    if(shards.size>=12)shards.delete(shards.keys().next().value!);
    request=readLookup<Record<string,FeatureDetail>>(file);
    shards.set(file,request);
  }
  let records:Record<string,FeatureDetail>;
  try{records=await request}catch(error){if(shards.get(file)===request)shards.delete(file);throw error}
  const detail=records[id];
  if(!detail||detail.id!==id||detail.dataset!==ds.name||detail.top.length!==detail.emb_rows.length)
    throw Error('The local feature index and example records disagree.');
  return {detail,name:featureName(item),terms:item.terms,available:item.available,mapped:item.mapped,language:item.language};
}

export function exampleUrl(id:string){
  const match=/^histph:(\d{4}\.\d{4,5}(?:v\d+)?|[a-z][a-z.-]*[_/]\d{7}(?:v\d+)?)$/i.exec(id);
  return match?'https://arxiv.org/abs/'+match[1].replace('_','/'):undefined;
}
