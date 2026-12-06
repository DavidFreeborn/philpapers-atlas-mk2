import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';

const height=56,overscan=5;
export default function GroupList({count,render}:{count:number;render:(index:number)=>ReactNode}){
  const el=useRef<HTMLDivElement>(null),[offset,setOffset]=useState(0),[viewHeight,setHeight]=useState(400);
  const focus=useRef<number|null>(null);
  const windowed=count>512;
  const start=windowed?Math.max(0,Math.floor(offset/height)-overscan):0;
  const end=windowed?Math.min(count,Math.ceil((offset+viewHeight)/height)+overscan):count;
  useEffect(()=>{const node=el.current!;const resize=()=>setHeight(node.clientHeight);
    const observer=new ResizeObserver(resize);observer.observe(node);resize();return ()=>observer.disconnect()},[]);
  useLayoutEffect(()=>{const index=focus.current;if(index===null)return;
    const button=el.current?.querySelector<HTMLButtonElement>('[data-index="'+index+'"] button');
    if(button){button.focus({preventScroll:true});focus.current=null}
  },[start,end,offset]);
  function moveTo(index:number){
    const node=el.current!;const next=Math.max(0,Math.min(count-1,index));
    if(windowed){
      const top=next*height;
      if(top<node.scrollTop)node.scrollTop=top;
      else if(top+height>node.scrollTop+node.clientHeight)node.scrollTop=top+height-node.clientHeight;
      setOffset(node.scrollTop);
    }
    const button=node.querySelector<HTMLButtonElement>('[data-index="'+next+'"] button');
    if(button){button.focus({preventScroll:windowed});focus.current=null}else focus.current=next;
  }
  return <div className={'group-list'+(windowed?' windowed':'')} ref={el} role="group" aria-label="Available groups or features"
    onScroll={windowed?e=>setOffset(e.currentTarget.scrollTop):undefined}
    onKeyDown={e=>{const item=(e.target as HTMLElement).closest<HTMLElement>('[data-index]');if(!item)return;
      const i=Number(item.dataset.index),page=Math.max(1,Math.floor(viewHeight/height));
      const keys:Record<string,number>={ArrowDown:i+1,ArrowUp:i-1,Home:0,End:count-1,PageDown:i+page,PageUp:i-page};
      if(e.key in keys){e.preventDefault();moveTo(keys[e.key])}}}>
    {count===0&&<p>No matching features.</p>}
    <div style={windowed?{height:count*height,position:'relative'}:undefined}>
      <div style={windowed?{position:'absolute',top:start*height,width:'100%'}:undefined}>
        {Array.from({length:Math.max(0,end-start)},(_,i)=>start+i).map(i=><div key={i} data-index={i} style={windowed?{height}:undefined}>{render(i)}</div>)}
      </div>
    </div>
  </div>
}
