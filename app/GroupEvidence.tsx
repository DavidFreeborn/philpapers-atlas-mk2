import PendingTitle from './PendingTitle';
import {useEffect,useMemo,useState} from 'react';
import {fmt,type Group} from './data';
import {displayTitle,type PaperIndex} from './lookups';
import {termsFor,titleReference} from './titleTerms';

export function sample(rows:readonly number[],size=6){const n=Math.min(size,rows.length);
  return Array.from({length:n},(_,i)=>rows[Math.floor((i+.5)*rows.length/n)])}

export function GroupEvidence({group,rows,papers,open}:{group:Group;rows:number[];papers:PaperIndex;open:(i:number)=>void}){
  const members=useMemo(()=>sample(rows),[rows]);
  const [terms,setTerms]=useState<string[]>(),[failed,setFailed]=useState(false),[attempt,retry]=useState(0);
  useEffect(()=>{
    let active=true;setTerms(undefined);setFailed(false);
    titleReference().then(ref=>{
      if(active)setTerms(termsFor(members.map(i=>papers[i][1]).filter(Boolean),ref))
    }).catch(()=>{if(active)setFailed(true)});
    return ()=>{active=false}
  },[members,papers,attempt]);
  return <section><h3>Label evidence</h3>
    {group.language&&<p><b>Title language.</b> {group.language.description}</p>}
    {group.tagged!==undefined&&<p>{fmt(group.tagged)} of {fmt(group.count)} papers have informative subject tags.{group.terms?.length?' Leading terms: '+group.terms.join(' · ')+'.':''}</p>}
    {group.context&&<p>Broader subject context comes from overlapping Dewey assignments. {fmt(group.context.n)} of {fmt(group.count)} members fall in {group.context.lens.slice(1)}-way cluster #{group.context.id}.</p>}
    {terms?.length?<p><b>Title TF–IDF</b> · {terms.join(' · ')}</p>:terms&&<p>The sampled titles share no distinctive term.</p>}
    {failed&&<p>The title-frequency reference is unavailable. <button onClick={()=>retry(n=>n+1)}>Retry</button></p>}
    <h3>Sample papers</h3>{members.map(i=><button className="hit" key={i} onClick={()=>open(i)}>{papers[i][2]?<PendingTitle row={i} record={papers[i]}/>:displayTitle(papers[i])} →</button>)}
  </section>
}
