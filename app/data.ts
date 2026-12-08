import type { AssociationLens } from './associationAnalysis';
import type { LanguageNote } from './titleLanguages';

export type Lens = Omit<AssociationLens,'clusters'> & {shortLabel:string;clusters:(AssociationLens['clusters'][number] & {language?:LanguageNote;tagged?:number;terms?:string[];context?:{lens:string;id:number;n:number}})[]};
export type Group = Lens['clusters'][number];
export type Catalog = { n:number; nem:number; date:string; jointVariance:number; homeBounds:Record<string,number[][]>; tagged:number; lenses:Lens[] };
export type Feature = {id:number;label:string;n_docs:number;terms:string[];exampleTitle?:string;available:number;mapped:number;chunk:number;language?:LanguageNote};
export type Dataset = {name:string;layer:string;latents:Feature[];bundled:number[];chunks:string[];fvu?:number};
export type Example = {id:string;t:string;act:number};
type LabelCandidates={title_ngrams?:string[];subject_area?:string};
export type FeatureDetail = {label_cands?:LabelCandidates;cands?:LabelCandidates;dataset:string;id:number;label:string;top:Example[];emb_rows:number[]};
export type Hit = {doc_id:string;emb_row:number;title:string;authors?:string;year?:number;score?:number};
export type Paper = Hit & {abstract?:string;fulltext?:string;categories?:{name:string}[];n_chunks:number;chunks?:[number,number,number,string][]};
export type Compare = {dewey:Hit[];nemotron:Hit[]|null;nemotron_note?:string};
export type Selection = {key:string;name:string;source:string;rows:number[];topCount?:number;scores?:Map<number,number>};
export async function json<T>(path:string,signal?:AbortSignal):Promise<T>{
  const hosted=location.hostname==='davidfreeborn.github.io'||location.hostname==='www.davidpeterwallisfreeborn.com';
  const url=hosted&&path.startsWith('api/')
    ? 'https://www.davidpeterwallisfreeborn.com/api/philpapers-mk2/'+path.slice(4)
    : path;
  const r=await fetch(url,{signal});
  if(!r.ok) throw new Error('Could not load '+(path.startsWith('api/')?'the source record. Check your connection and retry.':path));
  return r.json();
}
export async function bytes(path:string){
  const r=await fetch('data/'+path);
  if(!r.ok) throw new Error('Missing map file: '+path);
  return r.arrayBuffer();
}
export const fmt=(n:number)=>n.toLocaleString('en-GB');
export const palette=['#f1aa66','#81bff2','#b1cc7c','#da8fbe','#6bc8b5','#edcf78','#a392e8','#dd907b','#7fb1c4','#bba170','#93caa2','#dea5e3','#859ce6','#dbba9d','#b0a7c0','#c1ce9f'];
export const muted='#515762';
export function colour(rank:number){
  if(rank<0)return muted;
  if(rank<palette.length)return palette[rank];
  // Golden-angle hue spacing with alternating lightness for long categorical lists.
  const hue=(rank*137.508)%360,s=.58,l=[.63,.74,.55][rank%3];
  const channel=(n:number)=>{const k=(n+hue/30)%12;return Math.round(255*(l-s*Math.min(l,1-l)*Math.max(-1,Math.min(k-3,9-k,1)))).toString(16).padStart(2,'0')};
  return '#'+channel(0)+channel(8)+channel(4);
}
export function rankedExamples(f:FeatureDetail,limit:number) {
  return f.top.map((ex,i)=>({...ex,row:f.emb_rows[i]})).filter(e=>Number.isFinite(e.act)).sort((a,b)=>b.act-a.act).slice(0,limit);
}
export function heat(t:number){
  // Matched swatches and points: low pale yellow through orange to dark coral.
  const a=[255,232,139], b=[235,87,75];
  return '#'+a.map((v,i)=>Math.round(v+(b[i]-v)*t).toString(16).padStart(2,'0')).join('');
}
export function ranked(groups:Group[]){return [...groups].sort((a,b)=>b.count-a.count || a.id-b.id)}

export type PaperAssignment={lens:string;label:string;colour:string};
