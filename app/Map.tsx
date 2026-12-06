import PendingTitle from './PendingTitle';
import {useEffect, useRef, useState} from 'react';

import {displayTitle,type PaperIndex} from './lookups';
import type {PaperAssignment} from './data';

type Hover={row:number;x:number;y:number;flip:boolean;below:boolean};
type Props = {
  papers:PaperIndex;
  assignment:(row:number)=>PaperAssignment;
  points: Float32Array; homeBounds:number[][]; dimensions: 2 | 3; rgb: Uint8Array; selection: ReadonlySet<number>;
  row: number | null; focus: number; onPick: (row: number) => void;
  onClear: () => void; canClear: boolean;
};
const home = () => ({zoom: 1, x: 0, y: 0, yaw: 0, pitch: 0});
type Camera = ReturnType<typeof home>;
type Action = 'in' | 'out' | 'home' | 'fit' | 'locate' | 'left' | 'right' | 'up' | 'down';
const clampZoom = (value: number) => Math.max(.35, Math.min(96, value));
const vertex = `#version 300 es
layout(location=0) in vec3 pos;
layout(location=1) in vec4 color;
uniform vec3 origin, right, up;
uniform vec2 pan, scale;
uniform float size, depthScale, marker;
out vec4 c;
void main(){
  vec3 p=pos-origin;
  gl_Position=vec4((vec2(dot(p,right),dot(p,up))-pan)*scale,-dot(p,cross(right,up))*depthScale,1.);
  gl_PointSize=marker>0.?marker:size*(color.a>.90?1.45:color.a);
  c=vec4(color.rgb,color.a>.90?1.:color.a);
}`;
const fragment = `#version 300 es
precision highp float;
in vec4 c; uniform float marker; out vec4 outColor;
void main(){float r=distance(gl_PointCoord,vec2(.5));if(r>.5)discard;if(marker>0.){if(r<.31)discard;outColor=r>.40?vec4(1.):vec4(.05,.06,.09,1.);}else outColor=c;}`;

export default function MapView(props: Props) {
  const {points,dimensions,rgb,focus}=props;
  const canvas=useRef<HTMLCanvasElement>(null), latest=useRef(props);
  latest.current=props;
  const cameras=useRef(new WeakMap<Float32Array,Camera>());
  const control=useRef<(action:Action)=>void>(()=>{}), upload=useRef<()=>void>(()=>{});
  const [hover,setHover]=useState<Hover|null>(null);
  const [error,setError]=useState(''),[generation,restore]=useState(0);
  useEffect(()=>{
    const el=canvas.current!, gl=el.getContext('webgl2',{alpha:false,antialias:false});
    if(!gl){setError('WebGL 2 is unavailable in this browser. Paper search and the group lists are available.');return}
    const onLost=(event:Event)=>{event.preventDefault();setError('Map graphics interrupted. Waiting for the browser to restore them…')};
    const onRestored=()=>restore(n=>n+1);
    el.addEventListener('webglcontextlost',onLost);el.addEventListener('webglcontextrestored',onRestored);
    const program=gl.createProgram()!;
    for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const){
      const shader=gl.createShader(type)!;gl.shaderSource(shader,source);gl.compileShader(shader);gl.attachShader(program,shader);gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)){setError('Unable to initialise the atlas renderer.');gl.deleteProgram(program);return}
    setError('');
    const uniforms=Object.fromEntries(['origin','right','up','pan','scale','size','depthScale','marker'].map(k=>[k,gl.getUniformLocation(program,k)]));
    const vao=gl.createVertexArray(), position=gl.createBuffer(), colour=gl.createBuffer(), overlay=gl.createBuffer();
    gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,position);gl.bufferData(gl.ARRAY_BUFFER,points,gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,dimensions,gl.FLOAT,false,0,0);
    gl.bindBuffer(gl.ARRAY_BUFFER,colour);gl.bufferData(gl.ARRAY_BUFFER,latest.current.rgb.byteLength,gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,4,gl.UNSIGNED_BYTE,true,0,0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,overlay);
    const count=points.length/dimensions, min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<points.length;i+=dimensions){if(!Number.isFinite(points[i]))continue;
      for(let d=0;d<dimensions;d++){min[d]=Math.min(min[d],points[i+d]);max[d]=Math.max(max[d],points[i+d])}}
    const origin=min.map((v,d)=>Number.isFinite(v)?(v+max[d])/2:0);
    const spans=min.map((v,d)=>Number.isFinite(v)?max[d]-v:0), diameter=Math.hypot(...spans)||1;
    const [homeMin,homeMax]=props.homeBounds;
    const mid=homeMin.map((v,i)=>(v+homeMax[i])/2);
    const initial=()=>({...home(),x:mid[0]-origin[0],y:mid[1]-origin[1]});
    let cam=cameras.current.get(points)??initial(), frame=0, overlayCount=0;
    const right=[1,0,0], up=[0,1,0];
    const orient=()=>{const c=Math.cos(cam.yaw),s=Math.sin(cam.yaw),t=Math.sin(cam.pitch),p=Math.cos(cam.pitch);
      right[0]=c;right[2]=-s;up[0]=-s*t;up[1]=p;up[2]=-c*t};
    const unit=()=>.93*cam.zoom*Math.min(el.clientWidth/(homeMax[0]-homeMin[0]||1),el.clientHeight/(homeMax[1]-homeMin[1]||1));
    function render(){frame=0;const w=el.clientWidth,h=el.clientHeight;if(!w||!h||!gl)return;
      const d=Math.min(2,devicePixelRatio),width=Math.round(w*d),height=Math.round(h*d);
      if(el.width!==width)el.width=width;if(el.height!==height)el.height=height;
      gl.viewport(0,0,width,height);gl.clearColor(.071,.071,.102,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.useProgram(program);gl.bindVertexArray(vao);gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
      orient();gl.uniform3fv(uniforms.origin,origin);gl.uniform3fv(uniforms.right,right);gl.uniform3fv(uniforms.up,up);
      gl.uniform2f(uniforms.pan,cam.x,cam.y);gl.uniform2f(uniforms.scale,2*unit()/w,2*unit()/h);
      gl.uniform1f(uniforms.depthScale,dimensions===3?1/diameter:0);gl.uniform1f(uniforms.size,d*(1.45+.48*Math.log2(cam.zoom+1)));gl.uniform1f(uniforms.marker,0);
      if(dimensions===3)gl.enable(gl.DEPTH_TEST);else gl.disable(gl.DEPTH_TEST);
      gl.drawArrays(gl.POINTS,0,count);gl.disable(gl.DEPTH_TEST);
      if(overlayCount)gl.drawElements(gl.POINTS,overlayCount,gl.UNSIGNED_INT,0);
      // A focused paper remains visible above both the ordinary and the selected points.
      const row=latest.current.row;if(row!==null){gl.uniform1f(uniforms.marker,15*d);gl.drawArrays(gl.POINTS,row,1)}
    }
    const redraw=()=>{if(!frame)frame=requestAnimationFrame(render)};
    upload.current=()=>{
      const rgb=latest.current.rgb, selected:number[]=[];
      for(let i=0;i<count;i++)if(rgb[4*i+3]>=240)selected.push(i);
      overlayCount=selected.length;gl.bindVertexArray(vao);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,overlay);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(selected),gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER,colour);gl.bufferSubData(gl.ARRAY_BUFFER,0,rgb);redraw();
    };
    function project(i:number,axis:number[]){const j=i*dimensions;return (points[j]-origin[0])*axis[0]+(points[j+1]-origin[1])*axis[1]+(dimensions===3?(points[j+2]-origin[2])*axis[2]:0)}
    function frameRows(rows:Iterable<number>){orient();let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
      for(const i of rows){if(!Number.isFinite(points[i*dimensions]))continue;
        const x=project(i,right),y=project(i,up);x0=Math.min(x,x0);x1=Math.max(x1,x);y0=Math.min(y,y0);y1=Math.max(y1,y)}
      if(!Number.isFinite(x0))return;
      const base=unit()/cam.zoom;
      cam.zoom=clampZoom(.82*Math.min(el.clientWidth/Math.max(x1-x0,.001),el.clientHeight/Math.max(y1-y0,.001))/base);
      cam.x=(x0+x1)/2;cam.y=(y0+y1)/2;
    }
    control.current=action=>{
      clearHover();
      const {selection,row}=latest.current;
      if(action==='home')cam=initial();
      if(action==='in'||action==='out')cam.zoom=clampZoom(cam.zoom*(action==='in'?1.5:1/1.5));
      if(action==='fit')frameRows(selection);
      if(action==='locate'&&row!==null&&Number.isFinite(points[row*dimensions])){orient();cam.x=project(row,right);cam.y=project(row,up);cam.zoom=Math.max(cam.zoom,3)}
      if(action==='left'||action==='right'){const sign=action==='left'?-1:1;if(dimensions===3)cam.yaw+=sign*.15;else cam.x+=sign*40/unit()}
      if(action==='up'||action==='down'){const sign=action==='up'?1:-1;if(dimensions===3)cam.pitch=Math.max(-1.55,Math.min(1.55,cam.pitch+sign*.15));else cam.y+=sign*40/unit()}
      redraw();
    };
    // Index the view plane once per orientation. Pan and zoom reuse the same bins.
    const side=192,head=new Int32Array(side*side),next=new Int32Array(count);
    let indexedYaw=NaN,indexedPitch=NaN,hoverFrame=0;
    const cell=(v:number)=>Math.max(0,Math.min(side-1,Math.floor((v/diameter+.5)*side)));
    function pick(clientX:number,clientY:number){
      orient();
      if(indexedYaw!==cam.yaw||indexedPitch!==cam.pitch){
        head.fill(-1);
        for(let i=0;i<count;i++){
          if(!Number.isFinite(points[i*dimensions]))continue;
          const bin=cell(project(i,right))+side*cell(project(i,up));
          next[i]=head[bin];head[bin]=i;
        }
        indexedYaw=cam.yaw;indexedPitch=cam.pitch;
      }
      const rect=el.getBoundingClientRect(),u=unit(),x=cam.x+(clientX-rect.left-rect.width/2)/u,y=cam.y-(clientY-rect.top-rect.height/2)/u;
      const radius=6/u;let best=Infinity,priority=-1,chosen=-1;
      for(let iy=cell(y-radius);iy<=cell(y+radius);iy++)for(let ix=cell(x-radius);ix<=cell(x+radius);ix++){
        for(let i=head[ix+side*iy];i!==-1;i=next[i]){
          const dx=project(i,right)-x,dy=project(i,up)-y,dist=dx*dx+dy*dy;
          const level=latest.current.rgb[4*i+3];
          if(dist<=radius*radius&&(level>priority||(level===priority&&dist<best))){best=dist;priority=level;chosen=i}
        }
      }
      if(chosen<0)return null;
      const px=rect.width/2+(project(chosen,right)-cam.x)*u,py=rect.height/2-(project(chosen,up)-cam.y)*u;
      const inspector=el.closest('.work')?.querySelector('.inspector')?.getBoundingClientRect();
      const available=Math.min(rect.width,inspector?inspector.left-rect.left:rect.width);
      return {row:chosen,x:px,y:py,flip:px+300>available&&px>available/2,below:py<90};
    }
    function clearHover(){cancelAnimationFrame(hoverFrame);hoverFrame=0;setHover(null)}
    let mouseX=0,mouseY=0;
    function preview(e:PointerEvent){
      if(e.pointerType==='touch'||e.buttons)return;
      mouseX=e.clientX;mouseY=e.clientY;
      if(!hoverFrame)hoverFrame=requestAnimationFrame(()=>{
        hoverFrame=0;const hit=pick(mouseX,mouseY);
        setHover(old=>old?.row===hit?.row&&old?.x===hit?.x&&old?.y===hit?.y?old:hit);
      })
    }
    const pointers=new Map<number,{x:number;y:number}>();let moved=false,distance=0,start={x:0,y:0};
    const separation=()=>{const [a,b]=[...pointers.values()];return Math.hypot(a.x-b.x,a.y-b.y)};
    const down=(e:PointerEvent)=>{if(e.button!==0&&e.button!==1)return;clearHover();el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===1){moved=false;start={x:e.clientX,y:e.clientY}}else{moved=true;distance=separation()}};
    const move=(e:PointerEvent)=>{const p=pointers.get(e.pointerId);if(!p){preview(e);return}
      const dx=e.clientX-p.x,dy=e.clientY-p.y;p.x=e.clientX;p.y=e.clientY;
      if(pointers.size>=2){const d=separation();if(distance&&d)cam.zoom=clampZoom(cam.zoom*d/distance);distance=d}
      else{if(!moved&&Math.hypot(e.clientX-start.x,e.clientY-start.y)<4)return;moved=true;
        if(dimensions===3&&!e.shiftKey&&e.buttons!==4){cam.yaw-=dx*.007;cam.pitch=Math.max(-1.55,Math.min(1.55,cam.pitch+dy*.007))}
        else{cam.x-=dx/unit();cam.y+=dy/unit()}}
      redraw()};
    const finish=(e:PointerEvent)=>{if(pointers.has(e.pointerId)&&!moved&&e.type==='pointerup'){const hit=pick(e.clientX,e.clientY);if(hit)latest.current.onPick(hit.row)}pointers.delete(e.pointerId)};
    const wheel=(e:WheelEvent)=>{clearHover();e.preventDefault();const r=el.getBoundingClientRect(),dx=e.clientX-r.left-r.width/2,dy=e.clientY-r.top-r.height/2,old=unit();
      const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?r.height:1);
      cam.zoom=clampZoom(cam.zoom*Math.exp(-delta*.0015));cam.x+=dx*(1/old-1/unit());cam.y-=dy*(1/old-1/unit());redraw()};
    const events=[['pointerdown',down],['pointermove',move],['pointerup',finish],['pointercancel',finish],['lostpointercapture',finish]] as const;
    for(const [name,fn] of events)el.addEventListener(name,fn);
    el.addEventListener('wheel',wheel,{passive:false});
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')clearHover()};
    el.addEventListener('pointerleave',clearHover);window.addEventListener('keydown',escape);
    setHover(null);
    const observer=new ResizeObserver(()=>{clearHover();redraw()});observer.observe(el);upload.current();
    return ()=>{cancelAnimationFrame(hoverFrame);el.removeEventListener('pointerleave',clearHover);window.removeEventListener('keydown',escape);cameras.current.set(points,cam);observer.disconnect();cancelAnimationFrame(frame);
      for(const [name,fn] of events)el.removeEventListener(name,fn);
      el.removeEventListener('wheel',wheel);el.removeEventListener('webglcontextlost',onLost);el.removeEventListener('webglcontextrestored',onRestored);
      for(const b of [position,colour,overlay])gl.deleteBuffer(b);gl.deleteVertexArray(vao);gl.deleteProgram(program);
      control.current=()=>{};upload.current=()=>{};
    };
  },[points,dimensions,generation]);
  useEffect(()=>upload.current(),[rgb]);
  useEffect(()=>{if(focus)control.current('locate')},[focus]);
  const description=dimensions===3?'Drag to orbit, Shift-drag to pan.':'Drag to pan.';
  const assignment=hover?props.assignment(hover.row):null;
  return <><canvas ref={canvas} tabIndex={0} aria-label={'Paper map. '+description+' Scroll or pinch to zoom. Arrow keys move the view.'}
    onKeyDown={e=>{const keys:Record<string,Action>={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down','+':'in','=':'in','-':'out',Home:'home'};
      if(keys[e.key]){e.preventDefault();control.current(keys[e.key])}}}/>
    {hover&&assignment&&<><i className="point-marker hover-marker" style={{left:hover.x,top:hover.y,background:assignment.colour}}/>
      <div className={'paper-tooltip mk2-hover'+(hover.flip?' left':'')+(hover.below?' below':'')} style={{left:hover.x,top:hover.y}} role="tooltip" data-row={hover.row}>
        <span style={{background:assignment.colour}}/><div><strong>{props.papers[hover.row][2]?<PendingTitle key={hover.row} row={hover.row} record={props.papers[hover.row]}/>:displayTitle(props.papers[hover.row])}</strong><small>{assignment.lens} · {assignment.label}</small></div></div></>}
    {error&&<p role="alert" className="map-error">{error}</p>}
    <div className="navigation"><button aria-label="Zoom in" onClick={()=>control.current('in')}>+</button><button aria-label="Zoom out" onClick={()=>control.current('out')}>−</button>
      <button onClick={()=>control.current('home')}>Reset view</button>
      {props.selection.size>0&&<button onClick={()=>control.current('fit')}>Fit selection</button>}
      <button disabled={!props.canClear} onClick={props.onClear}>Deselect</button></div></>
}
