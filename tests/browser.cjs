// Production browser checks. Observe the real camera uniforms and GPU colour uploads.
const {chromium}=require('playwright-core');
const {gunzipSync}=require('node:zlib');
const assert=require('node:assert/strict'), fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const get=p=>fs.readFileSync(path.join(process.env.MK2_DATA_DIR||'public/data',p)), cat=JSON.parse(get('catalog.json'));
const base=process.env.MK2_TEST_URL||'http://127.0.0.1:4328/';
const manifest=JSON.parse(get('lookups/manifest.json'));
const lookup=file=>JSON.parse(gunzipSync(get('lookups/'+file)));
const papers=lookup(manifest.papers), sets=lookup(manifest.catalog);
const feature=JSON.parse(get('examples/dewey/3455.json'));
const ranked=feature.top.map((ex,i)=>[ex.act,feature.emb_rows[i]]).sort((a,b)=>b[0]-a[0]);
async function main(){
 const browser=await chromium.launch({channel:'chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1400,height:860}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(n=>{
    const gl=WebGL2RenderingContext.prototype,names=new WeakMap();
    window.draw={uniforms:{},resize:0,uploads:0};
    for(const prop of ['width','height']){
      const def=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,prop);
      Object.defineProperty(HTMLCanvasElement.prototype,prop,{...def,set(value){window.draw.resize++;def.set.call(this,value)}});
    }
    const get=gl.getUniformLocation;gl.getUniformLocation=function(p,key){const loc=get.call(this,p,key);if(loc)names.set(loc,key);return loc};
    for(const method of ['uniform2f','uniform3fv']){
      const orig=gl[method];gl[method]=function(loc,...vals){
        window.draw.uniforms[names.get(loc)]=method==='uniform3fv'?[...vals[0]]:vals;
        return orig.call(this,loc,...vals)
      }
    }
    const upload=gl.bufferSubData;gl.bufferSubData=function(target,offset,data){
      if(data instanceof Uint8Array&&data.length===4*n){window.draw.colours=data;window.draw.uploads++}return upload.apply(this,arguments)
    };
  },cat.n);
  const offline=process.argv.includes('--offline'),staleRequests=[];
  if(offline)await page.route('**/api/**',route=>route.abort());
  await page.route(/\/api\/(?:light|latents)\//,route=>{staleRequests.push(route.request().url());return route.abort()});
  await page.addInitScript(()=>{
    window.featureRequests=[];
    const fetch=window.fetch;window.fetch=(resource,...args)=>{
      const url=String(resource);
      if(url.includes('data/lookups/'))window.featureRequests.push(url);
      return fetch.call(window,resource,...args);
    };
    new MutationObserver(()=>{
      const tip=document.querySelector('[role=tooltip]');
      if(tip&&!window.firstTip)window.firstTip=[Number(tip.dataset.row),tip.querySelector('strong').textContent];
    }).observe(document,{subtree:true,childList:true,characterData:true});
  });
  await page.goto(base);await page.waitForFunction(()=>window.draw.uniforms.scale);
  await page.screenshot({path:path.join(os.tmpdir(),'mk2-qa-desktop.png')});
  const camera=()=>page.evaluate(()=>JSON.stringify(window.draw.uniforms));
  const tick=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const lens=page.getByLabel('Map colours'), source=page.getByLabel('Select groups from');
  assert.equal(await lens.inputValue(),'k24');assert.equal(await page.locator('.caption,.tooltip,.edition').count(),0);
  assert.equal(await page.getByText('Explore papers').count(),0);
  const labels=get('k24.bin');
  async function hoverPoint(path,dimensions){
    const uniforms=JSON.parse(await camera()),buffer=get(path),canvas=await page.locator('canvas').boundingBox();
    for(let i=0;i<cat.n;i++){
      const p=[0,0,0].map((_,j)=>(j<dimensions?buffer.readFloatLE((i*dimensions+j)*4):0)-uniforms.origin[j]);
      const dot=v=>p.reduce((sum,n,j)=>sum+n*v[j],0);
      const x=canvas.width/2*(1+(dot(uniforms.right)-uniforms.pan[0])*uniforms.scale[0]);
      const y=canvas.height/2*(1-(dot(uniforms.up)-uniforms.pan[1])*uniforms.scale[1]);
      if(!(x>60&&x<canvas.width*.45&&y>90&&y<canvas.height-100))continue;
      await page.mouse.move(canvas.x+x,canvas.y+y);const tip=page.getByRole('tooltip');await tip.waitFor();
      return {row:Number(await tip.getAttribute('data-row')),tip,x:canvas.x+x,y:canvas.y+y};
    }
    throw Error('No fixture point in viewport');
  }
  const original=await camera(),uploads=await page.evaluate(()=>window.draw.uploads);
  const h=await hoverPoint('dewey.xy',2),k=labels.readInt16LE(h.row*2),g=cat.lenses.find(l=>l.id==='k24').clusters.find(c=>c.id===k);
  assert.ok((await h.tip.innerText()).includes(g.label+' · #'+k));
  const paperTitle=r=>papers[r][1]||'Untitled record · '+papers[r][0];
  const firstTip=await page.evaluate(()=>window.firstTip);
  assert.equal(firstTip[1],paperTitle(firstTip[0]),'first rendered tooltip must already have its local title');
  assert.equal(await h.tip.locator('strong').textContent(),paperTitle(h.row));
  assert.equal(await page.evaluate(()=>window.draw.uploads),uploads);
  const title=await h.tip.locator('strong').innerText();
  await page.mouse.click(h.x,h.y);await page.getByRole('heading',{name:title,exact:true}).waitFor();
  assert.ok((await page.locator('.current-assignment').innerText()).includes(g.label));
  assert.ok(await page.getByRole('button',{name:'Locate on map',exact:true}).isEnabled());
  assert.equal(await page.getByRole('link',{name:'PhilPapers ↗'}).getAttribute('href'),'https://philpapers.org/rec/'+encodeURIComponent(papers[h.row][0].replace(/^-/,'')));
  await lens.selectOption('period');assert.match(await page.locator('.current-assignment').innerText(),/Publication period/);
  await page.keyboard.press('Escape');await tick();assert.equal(await camera(),original);

  for(const [id,count] of [['k24',24],['k96',96],['k384',384],['category',cat.lenses.find(l=>l.id==='category').clusters.length]]){
    await lens.selectOption(id);await tick();
    const n=await page.evaluate(()=>{const a=window.draw.colours,keys=new Set();for(let i=0;i<a.length;i+=4)if(a[i+3]===190)keys.add(a[i]*65536+a[i+1]*256+a[i+2]);return keys.size});
    assert.equal(n,count,'all assigned colours in '+id);
  }
  await lens.selectOption('k8192');await page.getByLabel('Colour all').check();
  await page.locator('.group-entry').first().focus();await page.keyboard.press('End');
  await page.waitForFunction(()=>document.activeElement.closest('[data-index]')?.dataset.index==='8191');
  assert.ok(await page.locator('.group-entry').count()<60);
  await lens.selectOption('k24');const before=await page.evaluate(()=>({...window.draw,colours:null}));
  const rect=await page.locator('canvas').boundingBox(),x=rect.x+rect.width*.44,y=rect.y+rect.height*.5;
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+65,y+10,{steps:8});await page.mouse.up();
  await page.mouse.wheel(0,-155);await tick();await page.waitForTimeout(100);
  const moved=await camera();assert.notEqual(moved,JSON.stringify(before.uniforms));
  assert.equal(await page.evaluate(()=>window.draw.resize),before.resize);
  assert.equal(await page.evaluate(()=>window.draw.uploads),before.uploads);
  await source.selectOption('k24');await page.locator('.group-entry[title*=" · #0 ·"]').click();
  await page.getByRole('heading',{name:'Label evidence'}).waitFor();
  await page.locator('.inspector section .hit').first().waitFor();
  await source.selectOption('k96');const second=page.locator('.group-entry').first();
  await second.click();assert.match(await page.locator('.selected-groups').innerText(),/2/);
  await second.click();await tick();assert.equal(await camera(),moved);
  await source.selectOption('sae');await page.locator('.feature-find summary').click();
  await page.getByLabel('Find a feature').fill('3455');await page.locator('.group-entry').filter({hasText:'#3455'}).click();
  await page.locator('.feature-origin').filter({hasText:feature.label}).waitFor();
  await page.getByLabel('Top examples').fill('7');assert.equal(await page.locator('.group-entry').first().getAttribute('aria-pressed'),'true');
  const expected=new Set(ranked.slice(0,7).map(v=>v[1]).filter(i=>i>=0));
  for(let i=0;i<cat.n;i++)if(labels.readInt16LE(i*2)===0)expected.add(i);
  await tick();assert.equal(await camera(),moved);
  const actual=await page.evaluate(()=>{const ids=[];window.draw.colours.forEach((v,i)=>{if(i%4===3&&v===245)ids.push((i-3)/4)});return ids});
  assert.deepEqual(actual,[...expected].sort((a,b)=>a-b));
  await page.getByRole('button',{name:'Colour map by activation'}).click();await tick();assert.equal(await camera(),moved);
  await page.getByLabel('Top examples').fill('500');assert.equal(await page.getByLabel('Top examples').inputValue(),'100');assert.equal(await page.locator('.inspector .hit').count(),feature.top.length);
  await page.getByLabel('Top examples').fill('3');assert.equal(await page.locator('.inspector .hit').count(),3);
  await page.getByLabel('Find a feature').fill('19824');
  const six=page.locator('.group-entry').filter({hasText:'#19824'});await six.click();
  await page.waitForFunction(()=>document.querySelector('.count-control input')?.max==='6');
  await page.getByLabel('Top examples').fill('150');assert.equal(await page.getByLabel('Top examples').inputValue(),'6');
  assert.match(await page.locator('.selected-groups summary').innerText(),/3/);
  const firstRows=ranked.slice(0,3).map(x=>x[1]),sixRows=JSON.parse(get('examples/dewey/19824.json')).emb_rows;
  for(const id of [...firstRows,...sixRows])assert.equal(await page.evaluate(i=>window.draw.colours[i*4+3],id),245);
  await page.getByLabel('Feature catalogue').selectOption('dewey_exp');
  await page.getByLabel('Find a feature').fill('28069');await page.locator('.group-entry').filter({hasText:'#28069'}).click();
  await page.waitForFunction(()=>document.querySelector('.count-control input')?.max==='8');
  assert.match(await page.locator('.selected-groups summary').innerText(),/4/);
  await page.getByLabel('Feature catalogue').selectOption('specter2-L1');await page.locator('.group-entry').first().click();
  await page.locator('.external-example').first().waitFor();assert.equal(await page.getByLabel('Top examples').inputValue(),'10');
  assert.match(await page.locator('#example-coverage').innerText(),/no atlas rows/);
  assert.equal(await page.locator('.external-example').first().getAttribute('href'),'https://arxiv.org/abs/physics/0408111');
  assert.match(await page.locator('.selected-groups summary').innerText(),/4/);
  await page.getByLabel('Feature catalogue').selectOption('dewey');await page.getByLabel('Find a feature').fill('19824');
  await six.click();assert.match(await page.locator('.selected-groups summary').innerText(),/3/);
  await page.locator('.selected-groups summary').click();
  await page.locator('.inspect-selected').filter({hasText:'#3455'}).click();
  await page.waitForFunction(()=>document.querySelector('.count-control input')?.value==='3');
  await page.locator('.selected-groups summary').click();
  await page.screenshot({path:path.join(os.tmpdir(),'mk2-qa-feature.png')});
  await page.locator('.inspector .hit').first().click();await tick();assert.equal(await camera(),moved);
  await page.keyboard.press('Escape');assert.equal(await page.locator('.inspector,.selected-groups').count(),0);assert.equal(await lens.inputValue(),'k24');
  assert.equal(await camera(),moved);
  await page.getByRole('button',{name:'Joint 3D',exact:true}).click();await tick();const joint=await camera();
  await hoverPoint('joint.xyz',3);await page.getByRole('tooltip').waitFor();
  await page.screenshot({path:path.join(os.tmpdir(),'mk2-qa-joint.png')});
  await page.locator('canvas').focus();await page.keyboard.press('ArrowLeft');await tick();assert.notEqual(await camera(),joint);
  await page.getByRole('button',{name:'Dewey',exact:true}).click();await tick();assert.equal(await camera(),moved);
  await page.getByRole('button',{name:'Nemotron',exact:true}).click();await tick();assert.match(await page.locator('.map-status').innerText(),/72,018/);
  await page.getByRole('button',{name:'Associations',exact:true}).click();await page.getByRole('button',{name:/Dewey O-means · 8,192 and Dewey O-means · 16,384/}).click();await page.locator('.residual-matrix button').first().waitFor();
  assert.match(await page.locator('.association-summary').innerText(),/138,083/);
  if(!offline){
    await page.getByLabel('Search papers',{exact:true}).fill('time travel');await page.getByRole('button',{name:'Submit paper search'}).click();
    await page.locator('.found .hit').filter({hasText:'Paradoxes of Time Travel to the Future'}).first().click();
    await page.getByRole('heading',{name:'Paradoxes of Time Travel to the Future',exact:true}).waitFor();
    await page.getByRole('button',{name:'Compare nearest papers'}).click();await page.getByRole('heading',{name:'Nemotron neighbours'}).waitFor();
    assert.ok(await page.locator('.paper-list button').count()>=2);await page.keyboard.press('Escape');
  }
  for(const [w,h] of [[768,780],[390,844],[1024,450],[700,430]]){
    await page.setViewportSize({width:w,height:h});await page.getByRole('button',{name:'Methodology',exact:true}).click();await page.getByRole('heading',{name:'Data and methods'}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.getByRole('button',{name:'Map',exact:true}).click();await tick();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    if(w===390){await page.getByRole('button',{name:'Groups',exact:true}).click();await source.selectOption('k24');await page.locator('.group-entry').first().click();
      assert.ok(await page.locator('.inspector').isVisible());await page.keyboard.press('Escape');await page.screenshot({path:path.join(os.tmpdir(),'mk2-qa-mobile.png')})}
  }
  // Delayed record A must still join the union if B finishes first.
  // Escape must cancel a pending selection even when its response arrives later.
  await page.setViewportSize({width:1400,height:860});
  await page.reload();await page.locator('canvas').waitFor();
  const catalogue=sets.find(s=>s.name==='dewey');
  const byId=(f)=>page.locator('.group-entry').filter({has:page.locator('small',{hasText:'#'+f.id+' ·'})}).first();
  const name=f=>f.terms.length?f.terms.join(' · '):f.exampleTitle?'Example · '+f.exampleTitle:'Feature #'+f.id;
  const firstFiles=await page.evaluate(()=>window.featureRequests.length);
  await source.selectOption('sae');
  for(const ds of sets){
    await page.getByLabel('Feature catalogue').selectOption(ds.name);
    const first=ds.latents[0],last=ds.latents.at(-1);
    assert.ok((await byId(first).textContent()).startsWith(name(first)));
    await page.locator('.group-entry').first().focus();await page.keyboard.press('End');
    await byId(last).waitFor();assert.ok((await byId(last).textContent()).startsWith(name(last)));
  }
  assert.equal(await page.evaluate(()=>window.featureRequests.length),firstFiles,'browsing feature names requested examples');
  await page.getByLabel('Feature catalogue').selectOption('dewey');
  await page.locator('.feature-find summary').click();
  const search=page.getByLabel('Find a feature');
  const distinctChunks=[0,1,2].map(i=>catalogue.latents.find(f=>f.chunk===i&&f.mapped>0));
  const [a,b,c]=distinctChunks;
  const record=f=>lookup(catalogue.chunks[f.chunk])[f.id];
  async function hold(f){
    let started,release,finished;
    const start=new Promise(r=>started=r),wait=new Promise(r=>release=r),finish=new Promise(r=>finished=r);
    const file=catalogue.chunks[f.chunk];
    await page.route('**/data/lookups/'+file,async route=>{
      started();await wait;
      await route.fulfill({body:get('lookups/'+file),contentType:'application/gzip'});finished();
    });
    return {start,release,finish};
  }
  async function choose(f){await search.fill(String(f.id));await byId(f).click()}
  const one=await hold(a),three=await hold(c);
  await choose(a);await one.start;
  assert.equal(await page.locator('.inspector h2').textContent(),name(a),'feature name appears before examples arrive');
  await choose(b);
  await page.locator('.selected-groups summary').filter({hasText:'(1)'}).waitFor();
  one.release();await page.locator('.selected-groups summary').filter({hasText:'(2)'}).waitFor();await tick();
  const expectedIds=[...new Set([...record(a).emb_rows,...record(b).emb_rows].filter(i=>i>=0))].sort((x,y)=>x-y);
  assert.deepEqual(await page.evaluate(()=>Array.from({length:window.draw.colours.length/4},(_,i)=>i).filter(i=>window.draw.colours[i*4+3]===245)),expectedIds);
  await choose(c);await three.start;await page.keyboard.press('Escape');three.release();await three.finish;await tick();
  assert.equal(await page.locator('.inspector,.selected-groups').count(),0);
  assert.deepEqual(staleRequests,[]);
  await page.getByRole('button',{name:'Methodology',exact:true}).click();
  const tab=await page.getByRole('heading',{name:'Data and methods'}).locator('..').innerText();
  const staticContext=await browser.newContext({javaScriptEnabled:false}),standalone=await staticContext.newPage();
  const methodPage=await standalone.goto(new URL('methodology.html',base).href);
  assert.ok(methodPage.ok());
  for(const heading of ['Map positions','Learned features and activation','Data sources and credit']){
    assert.ok(tab.includes(heading));await standalone.getByRole('heading',{name:heading,exact:true}).waitFor();
  }
  assert.equal(await standalone.locator('h3').last().innerText(),'Data sources and credit');
  assert.equal(await standalone.locator('.method-references li').count(),2);
  assert.match(await standalone.locator('.method-references').innerText(),/Cline, Alex/);
  assert.equal(await standalone.locator('script').count(),0);
  await staticContext.close();
  assert.deepEqual(errors,[]);console.log(offline?'Offline browser checks passed.':'Passed hover and paper assignment in the active lens, GPU camera stability, cross-catalogue SAE unions and caps, external examples, out-of-order and cancelled selections, 3D, search, retrieval, associations and four responsive sizes.');
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
