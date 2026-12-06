import {useEffect,useState} from 'react';
import {displayTitle,type PaperIndex} from './lookups';
import {json} from './data';
type Light={doc_id:string;emb_row:number;title:string|null};
const found = new Map<number,string>();
const queue: (()=>Promise<void>)[]=[];
let pending=0;
function next(){
  if(pending||!queue.length)return;
  const task=queue.shift()!;pending++;
  task().finally(()=>{pending--;next()});
}
export default function PendingTitle({row,record}:{row:number;record:PaperIndex[number]}){
  const [live,setLive]=useState<string>();
  useEffect(()=>{
    let active=true;
    if(!record[2]||found.has(row))return;
    queue.push(async()=>{
      if(!active)return;
      try{
        const data=await json<Light>('api/light/'+row);
        if(data.emb_row!==row)return;
        const title=data.title||'Untitled record · '+data.doc_id;
        found.set(row,title);if(active)setLive(title);
      }catch{if(active)setLive(record[0]||'Title unavailable')}
    });
    next();
    return ()=>{active=false};
  },[row,record]);
  return <>{found.get(row)||live||displayTitle(record)}</>
}
