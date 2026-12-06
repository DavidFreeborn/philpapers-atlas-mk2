import {useEffect,useRef,useState} from 'react';
import {json,fmt,type Paper,type Compare,type Hit,type PaperAssignment} from './data';

import {displayTitle,type PaperIndex} from './lookups';

export function PaperView({record,row,open,locate,visible,space,selectNeighbours,assignment}:{record:PaperIndex[number];assignment:PaperAssignment;space:string;selectNeighbours:(rows:Hit[],name:string,key:string)=>void;row:number;open:(row:number)=>void;locate:()=>void;visible:boolean}){
  const [paper,setPaper]=useState<Paper>(),[compare,setCompare]=useState<Compare>(),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[attempt,retry]=useState(0);
  const [limit,setLimit]=useState('10'),[finding,setFinding]=useState(false);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>{pending.current?.abort()},[row,space]);
  async function highlight(){
    pending.current?.abort();const ctl=new AbortController();pending.current=ctl;
    setFinding(true);setErr('');
    try{
      const res=await json<{neighbours:Hit[];detail?:string}>('api/neighbours/'+row+'?'+new URLSearchParams({space,k:limit,id:record[0]}),ctl.signal);
      if(!res.neighbours?.length)throw Error(res.detail||'No neighbours available in this space.');
      if(ctl.signal.aborted)return;
      selectNeighbours(res.neighbours, res.neighbours.length+' neighbours of '+(paper?.title||paper?.doc_id),space+'/'+row+'/'+limit);
    }catch(e){if(!ctl.signal.aborted)setErr(String(e))}finally{setFinding(false)}
  }
  useEffect(()=>{const ctl=new AbortController();setErr('');
    json<Paper>('api/paper/'+row+'?'+new URLSearchParams({id:record[0]}),ctl.signal).then(setPaper).catch(e=>{if(!ctl.signal.aborted)setErr(e.message)});
    return ()=>ctl.abort()
  },[row,record,attempt]);
  async function neighbours(){setBusy(true);setErr('');try{setCompare(await json<Compare>('api/compare/'+row+'?'+new URLSearchParams({id:record[0]})))}catch(e){setErr(String(e))}finally{setBusy(false)}}
  const docId=record[0]||paper?.doc_id;
  return <><p className="eyebrow">Paper · row {row.toLocaleString()}</p>
    <h2>{paper?.title||displayTitle(record)}</h2>
    <div className="current-assignment"><small>{assignment.lens}</small><strong><i className="cluster-swatch" style={{background:assignment.colour}}/>{assignment.label}</strong></div>
    <div className="actions"><button onClick={locate} disabled={!visible}>Locate on map</button>
      {docId&&<a href={'https://philpapers.org/rec/'+encodeURIComponent(docId.replace(/^-/,''))} target="_blank" rel="noreferrer">PhilPapers ↗</a>}</div>
    {!visible&&<p>This paper has no position in the selected space.</p>}
    {err&&<p role="alert">{err} <button onClick={()=>paper?neighbours():retry(x=>x+1)}>Retry</button></p>}
    {!paper&&!err&&<p role="status">Loading paper details…</p>}
    {paper&&<><p>{[paper.authors,paper.year && paper.year<3000?paper.year:null].filter(Boolean).join(' · ')}</p>
      {!!paper.categories?.length&&<p className="muted">{paper.categories.map(c=>c.name).join(' · ')}</p>}
      <details open><summary>Abstract</summary><p>{paper.abstract||'No abstract supplied.'}</p></details>
      {paper.fulltext&&<details><summary>Text excerpt</summary><p className="excerpt">{paper.fulltext}</p></details>}
      {!!paper.chunks?.length&&<details><summary>Indexed passages ({fmt(paper.n_chunks)})</summary>{paper.chunks.map(c=><p key={c[0]}><b>§ {c[0]}</b> {c[3]}</p>)}</details>}
      <h3>Nearest papers</h3><div className="neighbour-controls"><label>Count<input aria-label="Neighbour count" type="number" min="1" max="50" value={limit} onChange={e=>setLimit(e.target.value)}/></label>
        <button disabled={finding || !visible || !Number.isInteger(+limit) || +limit<1 || +limit>50} onClick={highlight}>{finding?'Loading…':'Highlight '+space+' neighbours'}</button></div>
      <button onClick={neighbours} disabled={busy}>{busy?'Finding neighbours…':'Compare nearest papers'}</button>
      {compare&&(['dewey','nemotron'] as const).map(k=><section key={k}><h3>{k==='dewey'?'Dewey':'Nemotron'} neighbours</h3>{compare[k]?.length?<ol className="paper-list">{compare[k]!.map(h=><li key={h.doc_id}><button onClick={()=>open(h.emb_row)}>{h.title||h.doc_id}<small>{h.score?.toFixed(3)}</small></button></li>)}</ol>:<p>{compare.nemotron_note||'No neighbours available.'}</p>}</section>)}
    </>}
  </>
}

export function Search({open}:{open:(n:number)=>void}){
  const timer=useRef<number|undefined>(undefined);
  const [term,setTerm]=useState(''),[mode,setMode]=useState('text'),[hits,setHits]=useState<Hit[]|null>(null),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[request,setRequest]=useState<{term:string;mode:string}|null>(null);
  useEffect(()=>{if(!request)return;const ctl=new AbortController();setBusy(true);setErr('');setHits(null);
    json<Hit[]>('api/search?'+new URLSearchParams({q:request.term,mode:request.mode}),ctl.signal).then(h=>setHits(h.filter(x=>x.emb_row>=0))).catch(e=>{if(!ctl.signal.aborted)setErr(e.message)}).finally(()=>{if(!ctl.signal.aborted)setBusy(false)});
    return ()=>ctl.abort()
  },[request]);
  function changeTerm(value:string){close();setTerm(value);
    if(mode==='text'&&value.trim().length>=2)timer.current=window.setTimeout(()=>setRequest({term:value.trim(),mode}),350)}
  useEffect(()=>()=>window.clearTimeout(timer.current),[]);
  function close(){window.clearTimeout(timer.current);setRequest(null);setHits(null);setBusy(false);setErr('')}
  useEffect(()=>{function escape(e:KeyboardEvent){if(e.key==='Escape'){close();setTerm('')}}window.addEventListener('keydown',escape);return ()=>window.removeEventListener('keydown',escape)},[]);
  return <div className="searchbox"><form onSubmit={e=>{e.preventDefault();window.clearTimeout(timer.current);if(term.trim().length>=2)setRequest({term:term.trim(),mode})}}>
    <input aria-label="Search papers" type="search" placeholder="Search papers…" value={term} onChange={e=>changeTerm(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){close();setTerm('')}}}/>
    <select aria-label="Search method" value={mode} onChange={e=>{close();setMode(e.target.value)}}><option value="text">Full text</option><option value="dewey">Dewey semantic</option><option value="nemotron">Nemotron semantic</option></select>
    <button aria-label="Submit paper search" disabled={term.trim().length<2}>Search</button></form>
    {(busy||err||hits)&&<div className="found"><button className="close" onClick={close} aria-label="Close search results">×</button>
      <p role="status">{busy?'Searching…':err||fmt(hits?.length??0)+' results'}</p>{hits?.map(h=><button className="hit" key={h.doc_id} onClick={()=>{open(h.emb_row);close()}}>{h.title||h.doc_id}<small>{[h.authors,h.year].filter(Boolean).join(' · ')}</small></button>)}</div>}</div>
}
