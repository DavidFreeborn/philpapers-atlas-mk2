import PendingTitle from './PendingTitle';
import {createRoot} from 'react-dom/client';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import CorrelationWorkspace from './CorrelationWorkspace';
import MapView from './Map';
import GroupList from './GroupList';
import FeatureRow from './FeatureRow';
import {featureName,loadFeature,scoresFor,exampleUrl,type FeatureInfo} from './features';
import {GroupEvidence,sample} from './GroupEvidence';
import {languageNote} from './titleLanguages';
import {PaperView,Search} from './Inspector';
import {bytes,colour,fmt,heat,json,muted,ranked,rankedExamples,type Catalog,type Dataset,type Feature,type Group,type Selection} from './data';
import {loadLookups,displayTitle,type PaperIndex} from './lookups';
import methodology from 'virtual:atlas-methodology';
import './globals.css';
import './mk2.css';

type Space='dewey'|'nemotron'|'joint';
const spaces:Record<Space,string>={dewey:'Dewey',nemotron:'Nemotron',joint:'Joint 3D'};
type Snapshot={papers:PaperIndex;catalog:Catalog;sets:Dataset[];positions:Record<Space,Float32Array>;labels:Record<string,Int16Array>};
async function load():Promise<Snapshot>{
  const catalogAndLabels=json<Catalog>('data/catalog.json').then(async catalog=>{
    const entries=await Promise.all(catalog.lenses.map(async lens=>
      [lens.id,new Int16Array(await bytes(lens.id+'.bin'))] as const));
    return {catalog,labels:Object.fromEntries(entries)};
  });
  const [{catalog,labels},{papers,sets,languages},dew,nem,joint]=await Promise.all([
    catalogAndLabels,loadLookups(),bytes('dewey.xy'),bytes('nemotron.xy'),bytes('joint.xyz')
  ]);
  if(papers.length!==catalog.n||dew.byteLength!==8*catalog.n||nem.byteLength!==dew.byteLength||joint.byteLength!==12*catalog.n||Object.values(labels).some(a=>a.length!==catalog.n))throw Error('Inconsistent snapshot row counts');
  if(languages){
    for(const lens of catalog.lenses)for(const group of lens.clusters){
      const evidence=languages.clusters[lens.id]?.[group.id];
      if(evidence){
        group.language=languageNote(evidence,languages);
        group.label+=group.language.suffix;
      }
    }
    for(const set of sets)for(const item of set.latents){
      const evidence=languages.features[set.name]?.[item.id];
      if(evidence)item.language=languageNote(evidence,languages);
    }
  }
  return {catalog,sets,papers,positions:{dewey:new Float32Array(dew),nemotron:new Float32Array(nem),joint:new Float32Array(joint)},labels}
}
function Boot(){const [snapshot,set]=useState<Snapshot>(),[err,fail]=useState('');
  useEffect(()=>{load().then(set).catch(e=>fail(e.message))},[]);
  return snapshot?<Atlas data={snapshot}/>:<main className="boot"><h1>PhilPapers Atlas Mk2</h1><p>{err||'Loading map…'}</p>{err&&<button onClick={()=>location.reload()}>Retry</button>}</main>}
type Inspection='paper'|'feature'|'selection'|null;
const keyOf=(ds:string,id:number)=>ds+'/'+id;
const packed=(hex:string,alpha:number)=>{const n=parseInt(hex.slice(1),16);return ((alpha<<24)|((n&255)<<16)|(n&0xff00)|(n>>>16))>>>0};

function Atlas({data}:{data:Snapshot}){
  const {catalog,sets,labels}=data;
  const [space,setSpace]=useState<Space>('dewey'),[lensId,setLens]=useState('k24'),[activation,setActivation]=useState(false),[browse,setBrowse]=useState('map');
  const [workspace,setWorkspace]=useState('Map'),[filter,setFilter]=useState(''),[all,setAll]=useState(false);
  const [dataset,setDataset]=useState('dewey'),[feature,setFeature]=useState<FeatureInfo|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [openingName,setOpeningName]=useState('');
  const [groups,setGroups]=useState<Selection[]>([]),[row,setRow]=useState<number|null>(null),[focus,locate]=useState(0);
  const [inspect,setInspect]=useState<Inspection>(null),[sidebar,setSidebar]=useState(()=>!matchMedia('(max-width:800px)').matches);
  const [topCount,setCount]=useState('100'),[applied,setApplied]=useState(100);
  const tickets=useRef(0),pendingSelections=useRef(new Map<string,symbol>()),limits=useRef(new Map<string,number>());
  const detail=feature?.detail;
  const featureId=detail?keyOf(detail.dataset,detail.id):'';
  useEffect(()=>{const mq=matchMedia('(max-width:800px)');const update=()=>setSidebar(!mq.matches);
    mq.addEventListener('change',update);return ()=>mq.removeEventListener('change',update)},[]);
  const lens=catalog.lenses.find(l=>l.id===lensId)!;
  const sourceId=browse==='map'?(activation?'sae':lensId):browse,source=catalog.lenses.find(l=>l.id===sourceId)??lens;
  const ds=sets.find(s=>s.name===dataset)!;
  const sourceLabels=useMemo(()=>{
    const byDataset=new Map<string,Map<string,number>>();
    for(const s of sets){const frequencies=new Map<string,number>();
      for(const g of s.latents){const word=g.label.toLowerCase();frequencies.set(word,(frequencies.get(word)??0)+1)}
      byDataset.set(s.name,frequencies)
    }
    return byDataset
  },[sets]);
  const sharedLabel=detail?sourceLabels.get(detail.dataset)?.get(detail.label.toLowerCase())??1:1;
  const candidates=detail?.label_cands??detail?.cands;
  const ordered=useMemo(()=>ranked(lens.clusters),[lens]),sourceOrder=useMemo(()=>ranked(source.clusters),[source]);
  const palette=useMemo(()=>new Map(ordered.map((g,i)=>[g.id,colour(i)])),[ordered]);
  const huge=ordered.length>512, checked=useMemo(()=>new Set(groups.map(g=>g.key)),[groups]);
  const rgbById=useMemo(()=>{
    if(!huge||all)return palette;
    const result=new Map(ordered.slice(0,64).map(g=>[g.id,palette.get(g.id)!]));
    for(const g of groups){const [key,id]=g.key.split('/');if(key===lensId)result.set(+id,palette.get(+id)!)}
    return result;
  },[huge,all,palette,ordered,groups,lensId]);
  const token=filter.toLowerCase().trim().replace(/^#/,'');
  const list=useMemo(()=>sourceId==='sae'?ds.latents.filter(g=>!token||g.label.toLowerCase().includes(token)||String(g.id).includes(token)||featureName(g).toLowerCase().includes(token)):sourceOrder,[sourceId,ds,sourceOrder,token]);
  const points=data.positions[space],dims=space==='joint'?3:2,vals=labels[lensId];
  const union=useMemo(()=>{const ids=new Set<number>();for(const g of groups)for(const i of g.rows)ids.add(i);return ids},[groups]);
  const distribution=useMemo(()=>{const counts=new Map<number,number>();let visible=0;
    for(const i of union){if(!Number.isFinite(points[dims*i]))continue;visible++;counts.set(vals[i],1+(counts.get(vals[i])||0))}
    return {visible,counts:[...counts].sort((a,b)=>b[1]-a[1])}},[union,vals,points,dims]);
  const examples=useMemo(()=>detail?rankedExamples(detail,applied):[],[detail,applied]);
  const featureRows=useMemo(()=>detail?scoresFor(detail,applied,catalog.n):new Map<number,number>(),[detail,applied,catalog.n]);
  const saeGroups=useMemo(()=>groups.filter(g=>g.scores?.size),[groups]);
  const strengths=useMemo(()=>{
    const result=new Map<number,number>();
    for(const group of saeGroups){
      const scores=group.scores!;let lo=Infinity,hi=-Infinity;
      for(const v of scores.values()){lo=Math.min(lo,v);hi=Math.max(hi,v)}
      for(const [i,v] of scores){
        const t=hi===lo?1:(v-lo)/(hi-lo);
        result.set(i,Math.max(t,result.get(i)??0));
      }
    }
    return result;
  },[saeGroups]);
  const base=useMemo(()=>{
    const arr=new Uint32Array(catalog.n);
    if(activation){arr.fill(packed('#353945',95));for(const [i,v] of strengths)arr[i]=packed(heat(v),245)}
    else{const table=new Map([...rgbById].map(([id,hex])=>[id,packed(hex,190)])),missing=packed(muted,125);
      for(let i=0;i<arr.length;i++)arr[i]=table.get(vals[i])??missing}
    return arr;
  },[activation,rgbById,strengths,vals,catalog.n]);
  const rgb=useMemo(()=>{
    if(!union.size&&row===null)return new Uint8Array(base.buffer);
    const a=new Uint32Array(base.length);
    if(union.size){
      a.fill(packed('#454855',90));
      const unscored=packed('#84909a',232);
      for(const i of union){
        a[i]=activation&&!strengths.has(i)?unscored:(base[i]&0xffffff)|(245<<24);
      }

    }else a.set(base);
    if(row!==null)a[row]=0xffffffff;
    return new Uint8Array(a.buffer);
  },[base,union,row,activation,strengths]);
  const clear=useCallback(()=>{tickets.current++;pendingSelections.current.clear();setGroups([]);setRow(null);setInspect(null);setFeature(null);setActivation(false);setBusy(false);setError('')},[]);
  useEffect(()=>{const fn=(e:KeyboardEvent)=>{if(e.key==='Escape'&&workspace==='Map'){clear();if(matchMedia('(max-width:800px)').matches)setSidebar(false)}};
    window.addEventListener('keydown',fn);return ()=>window.removeEventListener('keydown',fn)},[workspace,clear]);
  const validCount=Number.isSafeInteger(Number(topCount))&&Number(topCount)>0;
  const checkedFeature=checked.has(featureId);
  function toggle(g:Selection){setGroups(old=>old.some(x=>x.key===g.key)?old.filter(x=>x.key!==g.key):[...old,g])}
  function pickGroup(g:Group){tickets.current++;const rows:number[]=[];labels[source.id].forEach((v,i)=>{if(v===g.id)rows.push(i)});
    toggle({key:keyOf(source.id,g.id),name:labelOf(g,source.algorithm),source:source.name,rows});setBusy(false);setRow(null);setInspect(checked.has(keyOf(source.id,g.id))&&groups.length===1?null:'selection');if(matchMedia('(max-width:800px)').matches)setSidebar(false)}
  async function openFeature(id:number,catalogue=ds,inspectOnly=false){
    const key=keyOf(catalogue.name,id),ticket=++tickets.current,intent=Symbol(key);
    const previouslySelected=checked.has(key)||pendingSelections.current.has(key);
    if(!inspectOnly){
      if(previouslySelected){
        pendingSelections.current.delete(key);
        setGroups(old=>old.filter(g=>g.key!==key));
      }else pendingSelections.current.set(key,intent);
    }
    const item=catalogue.latents.find(item=>item.id===id);
    setOpeningName(item?featureName(item):'Feature #'+id);
    setError('');setBusy(true);setInspect('feature');setFeature(null);setRow(null);
    if(matchMedia('(max-width:800px)').matches)setSidebar(false);
    try{
      const info=await loadFeature(catalogue,id);
      const count=Math.min(limits.current.get(key)??info.available,info.available);
      if(!inspectOnly&&pendingSelections.current.get(key)===intent){
        pendingSelections.current.delete(key);
        const scores=scoresFor(info.detail,count,catalog.n);
        if(scores.size)setGroups(old=>[...old.filter(g=>g.key!==key),{
          key,name:info.name+' · #'+id,source:catalogue.name,rows:[...scores.keys()],scores,topCount:count
        }]);
      }
      if(ticket===tickets.current){setFeature(info);setCount(String(count));setApplied(count)}
    }catch(e){
      if(pendingSelections.current.get(key)===intent)pendingSelections.current.delete(key);
      if(ticket===tickets.current)setError(String(e))
    }finally{if(ticket===tickets.current)setBusy(false)}
  }
  function changeCount(value:string){
    const entered=Number(value);
    if(!feature||!Number.isSafeInteger(entered)||entered<1){setCount(value);return}
    const n=Math.min(entered,feature.available);setCount(String(n));setApplied(n);limits.current.set(featureId,n);
    if(checkedFeature){const scores=scoresFor(feature.detail,n,catalog.n);
      setGroups(old=>old.map(g=>g.key===featureId?{...g,rows:[...scores.keys()],scores,topCount:n}:g))}
  }
  function openPaper(n:number){if(!Number.isInteger(n)||n<0||n>=catalog.n)return;tickets.current++;setBusy(false);setWorkspace('Map');setRow(n);setInspect('paper');if(matchMedia('(max-width:800px)').matches)setSidebar(false)}
  function changeSource(id:string){tickets.current++;setBusy(false);setBrowse(id);setFilter('')}
  const loadLabels=useCallback(async(id:string)=>labels[id],[labels]);
  const mapCount=space==='dewey'?catalog.n:catalog.nem;
  const names=useMemo(()=>new Map(lens.clusters.map(g=>[g.id,labelOf(g,lens.algorithm)])),[lens]);
  function paperAssignment(i:number,compact=false){
    if(!activation)return {lens:lens.name,label:names.get(vals[i])??'Unassigned',colour:rgbById.get(vals[i])??muted};
    const matches=saeGroups.filter(g=>g.scores!.has(i));
    const shown=compact?matches.slice(0,2):matches;
    const matchText=shown.map(g=>g.source+' · '+g.name+' ('+g.scores!.get(i)!.toFixed(3)+')').join(' · ');
    return {lens:'SAE activation',label:matches.length?matchText+(shown.length<matches.length?' · +'+(matches.length-shown.length)+' more':''):'Outside selected feature examples',colour:strengths.has(i)?heat(strengths.get(i)!):muted};
  }
  const last=groups.at(-1);
  const detailGroup=useMemo(()=>{
    if(!last)return;
    const [key,id]=last.key.split('/');
    return catalog.lenses.find(l=>l.id===key)?.clusters.find(g=>g.id===+id);
  },[last,catalog]);
  const comparisonLenses=useMemo(()=>workspace!=='Associations'?[]:catalog.lenses.map(l=>l.algorithm==='cluster'?{...l,clusters:l.clusters.map(g=>({...g,label:labelOf(g,l.algorithm)}))}:l),[catalog,workspace]);
  const paint=activation?'activation':lensId;
  const hasFocus=!!(groups.length||row!==null||feature||inspect||activation);
  return <main className="mk2 atlas-app">
    <header className="atlas-header"><button className="atlas-brand" onClick={()=>{setWorkspace('Map');clear()}}><span className="brand-mark" aria-hidden="true"><i/><i/><i/></span><strong>PhilPapers Atlas <small>Mk2</small></strong></button>
      <Search open={openPaper}/><div className="header-actions"><nav className="atlas-tabs" aria-label="Atlas workspaces">{['Map','Associations','Methodology'].map(t=><button key={t} className={workspace===t?'active':''} aria-current={workspace===t?'page':undefined} onClick={()=>setWorkspace(t)}>{t}</button>)}</nav></div></header>
    <div className="work" hidden={workspace!=='Map'}>
      {sidebar&&<aside className="library" aria-label="Groups"><div className="lens-controls"><div className="lens-control-heading"><label htmlFor="paint">Map colours</label><button className="fold" aria-label="Collapse groups" onClick={()=>setSidebar(false)}>‹</button></div>
        <select id="paint" aria-label="Map colours" value={paint} onChange={e=>{const id=e.target.value;setActivation(id==='activation');if(id==='activation'){changeSource('map');if(feature)setInspect('feature')}else{setLens(id);setAll(false)}}}>
          {catalog.lenses.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}<option value="activation">SAE activation</option></select>
          {huge&&!activation&&<label className="check"><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/>Colour all {fmt(ordered.length)} groups</label>}</div>
        <div className="lens-controls group-source"><label htmlFor="source">Select groups from</label><select id="source" value={browse} onChange={e=>changeSource(e.target.value)}><option value="map">Map lens</option>{catalog.lenses.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}<option value="sae">SAE features</option></select></div>
        {sourceId==='sae'&&<div className="lens-controls group-source"><label htmlFor="dataset">Feature catalogue</label><select id="dataset" value={dataset} onChange={e=>{tickets.current++;setBusy(false);setDataset(e.target.value);setFilter('');if(inspect==='feature')setInspect(null)}}>{sets.map(s=><option key={s.name} value={s.name}>{s.name}{s.name.startsWith('specter2-')?' · external corpus':''} · {fmt(s.latents.length)}</option>)}</select></div>}
        <div className="panel-heading"><h2>{sourceId==='sae'?'Features':'Groups'} <span>{fmt(list.length)}</span></h2></div>
        {groups.length>0&&<details className="selected-groups"><summary>Selected groups ({groups.length})</summary><ul>{groups.map(g=><li key={g.key}>{g.scores?<button className="inspect-selected" onClick={()=>openFeature(Number(g.key.split('/')[1]),sets.find(s=>s.name===g.source)!,true)}>{g.name}<small>{g.source} · {fmt(g.rows.length)} papers</small></button>:<span>{g.name}<small>{g.source}</small></span>}<button onClick={()=>toggle(g)} aria-label={'Remove '+g.name}>×</button></li>)}</ul></details>}
        {sourceId==='sae'&&<details className="feature-find"><summary>Find a feature</summary><input aria-label="Find a feature" type="search" placeholder="Name, source label or feature number" value={filter} onChange={e=>{setFilter(e.target.value)}}/></details>}
        <button className={'cluster-row all-clusters '+(!hasFocus?'active':'')} aria-pressed={!hasFocus} onClick={clear}><i className="cluster-swatch constellation-swatch"/><strong>All papers</strong></button>
        <GroupList key={sourceId+dataset+token} count={list.length} render={i=>{const g=list[i];
          if(sourceId==='sae')return <FeatureRow key={keyOf(dataset,g.id)} item={g as Feature} selected={checked.has(keyOf(dataset,g.id))} onClick={()=>openFeature(g.id)}/>;
          const key=keyOf(source.id,g.id),active=checked.has(key),label=labelOf(g as Group,source.algorithm),meta=fmt((g as Group).count)+' papers';
          return <button className={'group-entry '+(active?'active':'')} key={key} aria-pressed={active}
            title={label+' · '+meta} onClick={()=>pickGroup(g as Group)}>
            <i className="cluster-swatch" style={{background:sourceId===lensId&&!activation?rgbById.get(g.id)??muted:muted}}/>
            <span>{label}<small>{meta}</small></span><b aria-hidden="true">{active?'✓':'+'}</b></button>}}/>
        <div className="map-status">{fmt(mapCount)} mapped papers{union.size>0&&<button onClick={()=>setInspect('selection')}>{fmt(distribution.visible)} highlighted · {fmt(union.size)} selected</button>}
          {activation&&<small>{saeGroups.length?saeGroups.length+' selected SAE '+(saeGroups.length===1?'feature':'features'):'Choose a mappable feature'}{strengths.size>0&&<> · low<i className="scale"/>high</>}</small>}</div>
      </aside>}
      <section className="plot" aria-label="Atlas map"><MapView papers={data.papers} points={points} homeBounds={catalog.homeBounds[space]} dimensions={dims} selection={union} rgb={rgb} row={row} assignment={i=>paperAssignment(i,true)} focus={focus} onPick={openPaper} onClear={clear} canClear={hasFocus}/>
        <div className="maphead">{!sidebar&&<button onClick={()=>setSidebar(true)}>Groups</button>}<div className="seg" aria-label="Projection">{(Object.keys(spaces) as Space[]).map(s=><button key={s} aria-pressed={space===s} title={s==='joint'?'Joint projection of papers mapped by both models. Drag to orbit.':spaces[s]+' 2D projection'} onClick={()=>setSpace(s)}>{spaces[s]}</button>)}</div>
          {!inspect&&(row!==null||groups.length>0||feature)&&<button onClick={()=>setInspect(row!==null?'paper':feature?'feature':'selection')}>Details</button>}</div>
      </section>
      {inspect&&<aside className="inspector"><button className="close" aria-label="Close details" onClick={()=>setInspect(null)}>×</button>
        {inspect==='paper'&&row!==null&&<PaperView key={row} record={data.papers[row]} assignment={paperAssignment(row)} row={row} space={space==='joint'?'dewey':space} selectNeighbours={(hits,name,id)=>{
          const key='neighbours/'+id;const rows=[...new Set(hits.map(h=>h.emb_row).filter(i=>Number.isInteger(i)&&i>=0&&i<catalog.n))];
          setGroups(old=>[...old.filter(g=>g.key!==key),{key,name,source:'Nearest papers',rows}]);setInspect('selection');
        }} visible={Number.isFinite(points[dims*row])} open={openPaper} locate={()=>locate(x=>x+1)}/>}
        {inspect==='paper'&&row!==null&&<details><summary>Group assignments</summary>{catalog.lenses.map(l=>{
          const id=labels[l.id][row],g=l.clusters.find(g=>g.id===id);
          return <div className="assignment" key={l.id}><small>{l.name}</small>{g?labelOf(g,l.algorithm):'Unassigned'}</div>
        })}</details>}
        {inspect==='selection'&&<><p className="eyebrow">Selection</p><h2>{fmt(union.size)} unique papers</h2><p>{fmt(distribution.visible)} visible in {spaces[space]}.</p>
          {groups.map(g=><button className="hit" key={g.key} onClick={()=>toggle(g)}>{g.name}<small>{g.source} · Remove</small></button>)}
          {!!union.size&&<><h3>Assignments in {lens.name}</h3>{distribution.counts.slice(0,10).map(([id,n])=><div className="distribution" key={id}><span>{names.get(id)??'Unassigned'}</span><b>{fmt(n)}</b></div>)}
          {last&&detailGroup?<GroupEvidence papers={data.papers} key={last.key} group={detailGroup} rows={last.rows} open={openPaper}/>:<><h3>Sample papers</h3>{sample([...union].filter(i=>Number.isFinite(points[dims*i]))).map(i=><button className="hit" key={i} onClick={()=>openPaper(i)}>{data.papers[i][2]?<PendingTitle row={i} record={data.papers[i]}/>:displayTitle(data.papers[i])} →</button>)}</>}<button onClick={clear}>Clear selection</button></>}</>}
        {inspect==='feature'&&<><p className="eyebrow">SAE feature</p><h2>{feature?.name??openingName}</h2>{busy&&<p role="status">Loading examples…</p>}{error&&<p role="alert">{error}</p>}
          {feature&&detail&&<><p>{detail.dataset} · #{detail.id}{checkedFeature?' · selected':''}</p>
            <p className="feature-origin">{feature.terms.length?'Descriptor from recurring terms in the supplied titles. ':''}Source label: <b>{detail.label}</b>{sharedLabel>1?' ('+fmt(sharedLabel)+' features in this catalogue)':''}.</p>
            {feature.language&&<p><b>Language of the supplied examples.</b> {feature.language.description}</p>}
            {candidates&&<details className="feature-candidates"><summary>Source label evidence</summary>{!!candidates.title_ngrams?.length&&<p>Title candidates · {candidates.title_ngrams.join(' · ')}</p>}{candidates.subject_area&&<p>Candidate subject · {candidates.subject_area}</p>}</details>}
            {feature.available>0&&<label className="count-control">Top examples<input type="number" min="1" max={feature.available} step="1" aria-invalid={!validCount} aria-describedby="example-coverage" value={topCount} onChange={e=>changeCount(e.target.value)} onBlur={()=>setCount(String(applied))}/></label>}
            <p id="example-coverage">{fmt(examples.length)} of {fmt(feature.available)} supplied examples, highest activation first. {feature.mapped?fmt([...featureRows.keys()].filter(i=>Number.isFinite(points[dims*i])).length)+' appear in this view.':'The source supplies no atlas rows for these examples.'}</p>
            {checkedFeature&&featureRows.size>0&&<div className="feature-actions"><button aria-pressed={activation} onClick={()=>setActivation(v=>!v)}>{activation?'Restore lens colours':'Colour map by activation'}</button></div>}
            <h3>Ranked examples</h3>{examples.map((ex,i)=>{
              const body=<>{ex.row>=0&&data.papers[ex.row][1]?data.papers[ex.row][1]:ex.t||ex.id}<small>Activation {ex.act.toFixed(3)}</small></>;
              if(featureRows.has(ex.row))return <button className="hit" key={i} onClick={()=>openPaper(ex.row)}>{body}</button>;
              const url=exampleUrl(ex.id);
              return url?<a key={i} className="external-example" href={url} target="_blank" rel="noreferrer">{body}<small>arXiv ↗</small></a>:<div className="external-example" key={i}>{body}</div>
            })}</>}</>}
      </aside>}
    </div>
    {workspace==='Associations'&&<CorrelationWorkspace lenses={comparisonLenses} defaultLensId="k24" loadLabels={loadLabels}/>}
    {workspace==='Methodology'&&<article className="methods"><a className="methods-permalink" href="./methodology.html" target="_blank" rel="noreferrer">Open standalone ↗</a><div dangerouslySetInnerHTML={{__html:methodology}}/></article>}
  </main>
}
function labelOf(g:Group,kind:string){return kind==='cluster'?g.label+' · #'+g.id:g.label}
createRoot(document.getElementById('root')!).render(<Boot/>);
