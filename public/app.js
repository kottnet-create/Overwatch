'use strict';
const M=ObservatoryModel,C=window.OBSERVATORY_CONFIG||{},$=id=>document.getElementById(id);
let data=M.demo(),mode='connecting',view='overview',eventLogRows=[],eventLogLoading=false,eventLogError='',tibberLive=null,tibberHistory=[],tibberPrices=null,refreshEnergyNodePanel=()=>{},groheStatus=null,groheDevices=[],groheHistory=[],groheSummary=null,groheRefreshPromise=null,groheLastRefreshAt=0,tapoStatus=null,tapoDevices=[],tapoHistory=[],tapoSummary=null,tapoRefreshPromise=null,tapoLastRefreshAt=0,nibePoints=[],nibePointUpdated=null,nibeHistoryRows=[],nibeLoadState='loading',nibeLoadMessage='Startar kontroll av myUplink…',nibeRefreshPromise=null,sourceStatuses=[];
const text=(id,value)=>$(id).textContent=value;
const formatTime=at=>new Date(at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const groheDisplayName=name=>String(name||'').replace(/^Mina\s+/i,'');
const value=(n,unit='W')=>Number.isFinite(n)?(unit==='W'?(n/1000).toFixed(2):unit==='%'?Math.round(n):n.toFixed(1)):'—';
const unitLabel=unit=>unit==='W'?'kW':unit;
const powerDisplay=n=>Number.isFinite(n)?(Math.abs(n)<1000?Math.round(n)+' W':(n/1000).toFixed(2)+' kW'):'—';
function message(s){text('message',s);}
function show(next){view=['overview','thermal','history','connections','grohe','tapo','connect'].includes(next)?next:'overview';document.querySelectorAll('.view').forEach(el=>el.hidden=el.id!==view);document.querySelectorAll('[data-view]').forEach(b=>{if(b.dataset.view===view)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});text('page-title',({overview:C.title||'Hemma, i överblick.',thermal:'Värmen, under kontroll.',history:'Historik ger perspektiv.',connections:'Dina anslutna system.',grohe:'Vatten och inomhusklimat.',tapo:'Tapo / Smart Home.',connect:'Anpassa Overwatch.'})[view]);render();if(view==='grohe'){renderGrohePage();refreshGrohe();}if(view==='tapo')refreshTapo();if(view==='connections'){renderEventLog();refreshEventLog();refreshGrohe();}}
function card(label,n,unit,note,kind='') {const el=document.createElement('article');el.className='card energy-card '+kind;const l=document.createElement('div');l.className='label';l.textContent=label;const r=document.createElement('div');r.className='reading';r.textContent=typeof n==='string'?n:unit==='W'?powerDisplay(n):value(n,unit);if(unit!=='W'){const u=document.createElement('small');u.textContent=unitLabel(unit);r.append(u);}const p=document.createElement('p');p.textContent=note;el.append(l,r,p);return el;}
function subset(hours=24){const to=Date.parse(data.samples.at(-1).at);return data.samples.filter(s=>Date.parse(s.at)>=to-hours*3600000);}
function chart(id,keys,samples){const el=$(id);el.replaceChildren();const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 800 230');svg.setAttribute('role','img');svg.setAttribute('aria-label',keys.map(k=>M.metrics[k].label).join(' och ')+' över tid');
 const finite=samples.flatMap(s=>keys.map(k=>s.values[k])).filter(Number.isFinite);if(!finite.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='Inga mätvärden i det här intervallet.';el.append(empty);return}
 let min=Math.min(...finite),max=Math.max(...finite);if(min===max){min-=1;max+=1}const pad=(max-min)*.12;min-=pad;max+=pad;const first=Date.parse(samples[0].at),end=Date.parse(samples.at(-1).at);
 function element(type,attributes,content){const e=document.createElementNS(ns,type);Object.entries(attributes).forEach(([k,v])=>e.setAttribute(k,v));if(content!==undefined)e.textContent=content;svg.append(e);return e;}
 for(let i=0;i<=3;i++){const y=20+i*58;element('line',{x1:48,x2:780,y1:y,y2:y,stroke:'#35432f'});element('text',{x:1,y:y+4},((max-i*(max-min)/3)/(M.metrics[keys[0]].unit==='W'?1000:1)).toFixed(1));}
 keys.forEach(key=>{let points=[],prev=null;function flush(){if(!points.length)return;element('polyline',{points:points.map(p=>p.slice(0,2).join(',')).join(' '),fill:'none',stroke:M.metrics[key].color,'stroke-width':2,'stroke-linejoin':'round'});for(const p of points){const single=points.length===1;const dot=element('circle',{cx:p[0],cy:p[1],r:3,fill:M.metrics[key].color,opacity:single?'1':'0','tabindex':single?'0':'-1'});const t=document.createElementNS(ns,'title');t.textContent=M.metrics[key].label+': '+value(p[2].values[key],M.metrics[key].unit)+' '+unitLabel(M.metrics[key].unit)+' · '+formatTime(p[2].at);dot.append(t);dot.onpointerenter=()=>dot.setAttribute('opacity','1');dot.onpointerleave=()=>dot.setAttribute('opacity',single?'1':'0');}points=[];}
 for(const s of samples){const n=s.values[key],at=Date.parse(s.at);if(!Number.isFinite(n)){flush();prev=null;continue}if(prev!==null&&at-prev>600000)flush();points.push([48+(at-first)/Math.max(1,end-first)*732,20+(max-n)/(max-min)*174,s]);prev=at;}flush();});
 element('text',{x:48,y:220},new Date(first).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}));element('text',{x:780,y:220,'text-anchor':'end'},new Date(end).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}));el.append(svg);
}

const COMPRESSOR_FREQUENCY_PARAMETER_ID='41778';
const isCompressorFrequencyPoint=p=>String(p?.parameterId??p?.id??'')===COMPRESSOR_FREQUENCY_PARAMETER_ID||/compressor.*frequency|frequency.*compressor|kompressor.*frekvens|frekvens.*kompressor|compressor.*speed|kompressor.*hastighet/i.test(String(p?.parameterName||p?.name||''));
function renderNibeHistoryChart(id,pattern,label,unit,parameterId=null){
 const host=$(id);if(!host)return;host.replaceChildren();
 const rows=nibeHistoryRows.filter(p=>(parameterId&&String(p.parameterId)===String(parameterId)||pattern.test(String(p.parameterName||'')))&&Number.isFinite(Number(p.value))).sort((a,b)=>Date.parse(a.timestamp)-Date.parse(b.timestamp));
 if(!rows.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='Ingen sparad NIBE-historik ännu. Den första mätningen sparas när den lokala servern startar.';host.append(empty);return;}
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 800 230');svg.setAttribute('role','img');svg.setAttribute('aria-label',label+' från lokalt sparade NIBE-mätvärden');
 const vals=rows.map(p=>Number(p.value));let min=Math.min(...vals),max=Math.max(...vals);if(min===max){min-=1;max+=1;}const pad=(max-min)*.12;min-=pad;max+=pad;
 const first=Date.parse(rows[0].timestamp),last=Date.parse(rows.at(-1).timestamp);
 const add=(tag,attrs,txt)=>{const el=document.createElementNS(ns,tag);Object.entries(attrs).forEach(([k,v])=>el.setAttribute(k,v));if(txt!==undefined)el.textContent=txt;svg.append(el);return el;};
 for(let i=0;i<=3;i++){const y=20+i*58;add('line',{x1:48,x2:780,y1:y,y2:y,stroke:'#35432f'});add('text',{x:1,y:y+4},(max-i*(max-min)/3).toFixed(1));}
 let segment=[],prev=null;const flush=()=>{if(!segment.length)return;if(segment.length===1)add('circle',{cx:segment[0][0],cy:segment[0][1],r:4,fill:'#ff7a24'});else add('polyline',{points:segment.map(p=>p.join(',')).join(' '),fill:'none',stroke:'#ff7a24','stroke-width':2.5,'stroke-linejoin':'round'});segment=[];};
 for(const row of rows){const at=Date.parse(row.timestamp),n=Number(row.value);if(prev!==null&&at-prev>10*60*1000)flush();const x=48+(at-first)/Math.max(1,last-first)*732,y=20+(max-n)/(max-min)*174;segment.push([x,y]);prev=at;}flush();
 add('text',{x:48,y:220},new Date(first).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}));
 add('text',{x:780,y:220,'text-anchor':'end'},new Date(last).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}));
 host.append(svg);
}
function nibeRowsFor(parameterId,parameterName){
 return nibeHistoryRows.filter(r=>(parameterId&&String(r.parameterId)===String(parameterId))||(!parameterId&&r.parameterName===parameterName)).sort((x,y)=>Date.parse(x.timestamp)-Date.parse(y.timestamp));
}
function nibeSparkline(rows){
 const values=rows.map(r=>Number(r.value)).filter(Number.isFinite);if(!values.length)return '';
 const min=Math.min(...values),max=Math.max(...values),range=max-min||1;
 return '<svg viewBox="0 0 220 58" aria-hidden="true"><polyline fill="none" stroke="#ff7a24" stroke-width="2.5" points="'+rows.map((r,i)=>{const n=Number(r.value);return (i/(Math.max(1,rows.length-1))*216+2)+','+(52-(n-min)/range*46)}).join(' ')+'"/></svg>';
}
function ensureNibeHistoryDialog(){
 let dialog=$('nibe-history-dialog');if(dialog)return dialog;
 dialog=document.createElement('dialog');dialog.id='nibe-history-dialog';dialog.className='nibe-history-dialog';
 dialog.innerHTML='<div class="nibe-dialog-head"><div><div class="eyebrow">NIBE / LOKAL HISTORIK</div><h2 id="nibe-dialog-title">Mäthistorik</h2><p id="nibe-dialog-meta" class="note"></p></div><button type="button" id="nibe-dialog-close" aria-label="Stäng historiken">✕</button></div><div class="nibe-dialog-range"><label for="nibe-dialog-hours">Tidsperiod</label><select id="nibe-dialog-hours"><option value="6">6 timmar</option><option value="24" selected>24 timmar</option><option value="168">7 dagar</option><option value="720">30 dagar</option></select></div><div id="nibe-dialog-chart" class="chart tall"></div><div class="table-scroll"><table><thead><tr><th>Tid</th><th>Värde</th></tr></thead><tbody id="nibe-dialog-table"></tbody></table></div>';
 document.body.append(dialog);
 $('nibe-dialog-close').onclick=()=>dialog.close();
 $('nibe-dialog-hours').onchange=()=>drawNibeDialog(dialog.dataset.parameterId,dialog.dataset.parameterName,dialog.dataset.unit);
 dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
 return dialog;
}
function drawNibeDialog(parameterId,parameterName,unit){
 const dialog=ensureNibeHistoryDialog(),hours=Number($('nibe-dialog-hours').value||24);
 const rows=nibeRowsFor(parameterId,parameterName).filter(r=>Date.parse(r.timestamp)>=Date.now()-hours*3600000);
 $('nibe-dialog-title').textContent=parameterName;
 $('nibe-dialog-meta').textContent=rows.length+' lokalt sparade mätvärden · '+unit+' · 30 dagars lagring';
 const chartHost=$('nibe-dialog-chart');chartHost.replaceChildren();
 if(rows.length<1){const empty=document.createElement('div');empty.className='empty';empty.textContent='Inga sparade mätvärden för den här givaren under vald period.';chartHost.append(empty);}
 else{
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 800 230');
  const vals=rows.map(r=>Number(r.value)),min=Math.min(...vals),max=Math.max(...vals),spread=max-min||1,first=Date.parse(rows[0].timestamp),last=Date.parse(rows.at(-1).timestamp);
  for(let i=0;i<=3;i++){const y=20+i*58,line=document.createElementNS(ns,'line');line.setAttribute('x1','48');line.setAttribute('x2','780');line.setAttribute('y1',y);line.setAttribute('y2',y);line.setAttribute('stroke','#35432f');svg.append(line);}
  let seg=[],prev=null;const flush=()=>{if(!seg.length)return;const line=document.createElementNS(ns,'polyline');line.setAttribute('points',seg.join(' '));line.setAttribute('fill','none');line.setAttribute('stroke','#ff7a24');line.setAttribute('stroke-width','2.5');svg.append(line);seg=[];};
  rows.forEach(r=>{const at=Date.parse(r.timestamp);if(prev!==null&&at-prev>10*60*1000)flush();const x=48+(at-first)/Math.max(1,last-first)*732,y=20+(max-Number(r.value))/spread*174;seg.push(x+','+y);prev=at;});flush();
  const label=document.createElementNS(ns,'text');label.setAttribute('x','48');label.setAttribute('y','220');label.textContent=new Date(first).toLocaleString();svg.append(label);const endLabel=document.createElementNS(ns,'text');endLabel.setAttribute('x','780');endLabel.setAttribute('y','220');endLabel.setAttribute('text-anchor','end');endLabel.textContent=new Date(last).toLocaleString();svg.append(endLabel);chartHost.append(svg);
 }
 const body=$('nibe-dialog-table');body.replaceChildren();rows.slice(-30).reverse().forEach(r=>{const tr=document.createElement('tr'),t=document.createElement('td'),v=document.createElement('td');t.textContent=new Date(r.timestamp).toLocaleString();v.textContent=Number(r.value).toFixed(2)+' '+unit;tr.append(t,v);body.append(tr);});
 if(!dialog.open)dialog.showModal();
}
function makeNibeCard(p){
 const rawLabel=String(p.parameterName||p.name||p.parameterId||'NIBE-givare').replace(/\\boffset\\b/ig,'').replace(/\\s+/g,' ').trim(),label=isCompressorFrequencyPoint(p)?'Kompressoraktivitet':rawLabel,id=String(p.parameterId??p.id??label),unit=String(p.parameterUnit||p.unit||''),n=p.value===-32768||p.value===null||p.value===undefined?null:Number(p.value);
 const el=card(label,n,unit,p.timestamp?'Uppdaterad '+new Date(p.timestamp).toLocaleTimeString():'Aktuellt värde från myUplink',/BT1|outdoor|utomhus/i.test(label)?'battery':'load');
 el.classList.add('nibe-click-card');el.tabIndex=0;el.setAttribute('role','button');el.setAttribute('aria-label','Visa historik för '+label);
 const preview=document.createElement('div');preview.className='nibe-hover-preview';const rows=nibeRowsFor(id,label);preview.innerHTML=rows.length?nibeSparkline(rows):'<span>Ingen lokal historik ännu</span>';
 const caption=document.createElement('small');caption.textContent=rows.length?rows.length+' sparade mätvärden · klicka för detaljer':'Historiken börjar sparas lokalt';preview.append(caption);el.append(preview);
 const open=()=>drawNibeDialog(id,label,unit);
 el.addEventListener('click',open);el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});
 return el;
}
function renderNibeCards(){
 const host=$('thermal-cards');if(!host)return;
 if(!nibePoints.length){host.replaceChildren(card('NIBE-GIVARE',null,'','Väntar på mätvärden från myUplink.','load'));return;}
 const seen=new Set(),points=nibePoints.filter(p=>{
  const id=String(p.parameterId??p.id??p.parameterName??p.name??''),name=String(p.parameterName||p.name||'');
  const wanted=!/\boffset\b/i.test(name)&&(/\bBT(?:1|2|3|6|7|10|11|12|50)\b/i.test(name)||isCompressorFrequencyPoint(p));
  if(!wanted||!id||seen.has(id))return false;seen.add(id);
  return p.value!==undefined&&p.value!==null&&Number.isFinite(Number(p.value))&&Number(p.value)!==-32768;
 });
 const order=['BT50','BT1','BT6','BT10','BT11','BT2'];
 const rank=point=>{const name=String(point.parameterName||point.name||'');const match=name.match(/\bBT(?:1|2|3|6|7|10|11|12|50)\b/i);const code=match?match[0].toUpperCase():'';const index=order.indexOf(code);return index<0?order.length:index;};
 points.sort((a,b)=>rank(a)-rank(b));
 host.replaceChildren(...points.map(makeNibeCard));
}

function wireNibeSpecialHistoryCards(){
 const specs=[{id:'thermal-chart',pattern:/\\(BT7\\)|varmvatten topp/i,label:'Varmvattentemperatur'},{id:'compressor-chart',pattern:/compressor.*frequency|kompressor.*frekvens|compressor.*speed|kompressor.*hastighet/i,label:'Kompressoraktivitet',match:isCompressorFrequencyPoint}];
 for(const spec of specs){const host=$(spec.id),panel=host?.closest('.chart-card');if(!panel)continue;const point=nibePoints.find(p=>spec.match?spec.match(p):spec.pattern.test(String(p.parameterName||p.name||'')));if(!point)continue;
  const pid=String(point.parameterId??point.id??point.parameterName??point.name),unit=String(point.parameterUnit||point.unit||'');
  panel.classList.add('nibe-click-card','nibe-special-card');panel.tabIndex=0;panel.setAttribute('role','button');panel.setAttribute('aria-label','Visa historik för '+spec.label);
  if(!panel.querySelector('.nibe-hover-preview')){const preview=document.createElement('div');preview.className='nibe-hover-preview';const rows=nibeRowsFor(pid,spec.label);preview.innerHTML=rows.length?nibeSparkline(rows):'<span>Ingen lokal historik ännu</span>';const caption=document.createElement('small');caption.textContent=rows.length?rows.length+' sparade mätvärden · klicka för detaljer':'Historiken börjar sparas lokalt';preview.append(caption);panel.append(preview);}
  panel.onclick=()=>drawNibeDialog(pid,spec.label,unit);panel.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();drawNibeDialog(pid,spec.label,unit);}};
 }
}
async function refreshMyUplink(){
 if(nibeRefreshPromise)return nibeRefreshPromise;
 nibeRefreshPromise=(async()=>{
 nibeLoadState='loading';nibeLoadMessage='Kontrollerar myUplink-status…';if(view==='thermal')render();
 const statusEl=$('myuplink-status'),detail=$('myuplink-detail'),systemsEl=$('myuplink-systems'),connect=$('myuplink-connect');
 if(!statusEl||!detail||!systemsEl)return;
 try{
  const response=await fetch('./api/myuplink/status',{cache:'no-store'});
  if(!response.ok)throw new Error('myUplink-status HTTP '+response.status);
  const status=await response.json();
  statusEl.className='tibber-state'+(status.connected?' online':' offline');
  statusEl.textContent=status.connected?'ANSLUTEN':'NOT ANSLUTEN';
  detail.textContent=status.connected?'myUplink account linked. Overwatch uses READSYSTEM only och sends GET requests.':'Anslut ditt myUplink-konto för att ge läsåtkomst till NIBE-systemet.';
  connect.hidden=Boolean(status.connected);
  systemsEl.textContent='';
  if(status.connected){
   nibeLoadMessage='Ansluten. Hämtar NIBE-system…';if(view==='thermal')render();
   const r=await fetch('./api/myuplink/systems',{cache:'no-store'}),result=await r.json();
   if(!r.ok)throw new Error(result.error||'Kunde inte läsa myUplink-systemen.');
   const payload=result.data||{},items=Array.isArray(payload)?payload:(payload.systems||payload.items||[]);
   const names=items.map(x=>x.name||x.systemName||x.title).filter(Boolean);
   systemsEl.textContent=items.length?'Hittade '+items.length+' system: '+(names.join(', ')||'myUplink-system')+'. Hämtar mätvärden från enheterna…':'myUplink är anslutet, men inga system returnerades.';
   statusEl.className='tibber-state online';statusEl.textContent='ANSLUTEN';
   nibeLoadMessage='System hittat. Hämtar tillgängliga mätpunkter…';if(view==='thermal')render();
   const pr=await fetch('./api/myuplink/points',{cache:'no-store'}),pointResult=await pr.json();
   if(!pr.ok){nibeLoadState='unavailable';systemsEl.textContent+=' Mätpunkterna kunde inte hämtas: '+(pointResult.error||'HTTP '+pr.status)+'.';render();return;}
   const devices=pointResult.devices||[],all=devices.flatMap(d=>(d.points||[]).map(p=>({...p,deviceName:d.deviceName||d.productName||'NIBE'})));
   nibePoints=all;nibePointUpdated=new Date().toISOString();nibeLoadMessage='Hämtade '+all.length+' NIBE-mätpunkter.';
   nibeLoadState=all.length?'ready':'empty';
   systemsEl.textContent+=' Hittade '+devices.length+' device(s) och '+all.length+' tillgängliga mätpunkter.';
   if(pointResult.diagnostics?.length)systemsEl.textContent+=' Detaljer: '+pointResult.diagnostics.map(d=>(d.deviceName||d.systemName||d.stage)+': '+d.error).join(' | ');
   // Show live NIBE cards as soon as points arrive; local history must not block first render.
   render();
   try{
    const hr=await fetch('./api/myuplink/history?hours=720',{cache:'no-store'});
    if(hr.ok){const saved=await hr.json();nibeHistoryRows=Array.isArray(saved.samples)?saved.samples:[];render();}
    else systemsEl.textContent+=' Den lokala NIBE-historiken är tillfälligt otillgänglig.';
   }catch(historyError){
    systemsEl.textContent+=' Den lokala NIBE-historiken är tillfälligt otillgänglig.';
   }

  }else{
   nibeLoadState='unavailable';nibeLoadMessage=status.message||'myUplink är inte anslutet.';render();
  }
 }catch(error){
  nibeLoadState='unavailable';nibeLoadMessage='Hämtningen från myUplink misslyckades: '+error.message;
  statusEl.className='tibber-state offline';statusEl.textContent='OTILLGÄNGLIG';
  detail.textContent='Kunde inte kontrollera myUplink-kontot: '+error.message;
  render();
 }
 })();
 try{return await nibeRefreshPromise;}finally{nibeRefreshPromise=null;}
}
async function refreshTibber(){
 const statusEl=$('tibber-status'), detail=$('tibber-detail');
 if(!statusEl||!detail)return;
 try{
  const response=await fetch('./api/tibber/status',{cache:'no-store'});
  if(!response.ok)throw new Error('Tibbers statusadress returnerade HTTP '+response.status);
  const status=await response.json(),live=status.latest;tibberLive=(status.status==='connected'&&!status.stale&&live)?status:null;if(tibberLive)mode='live';
  if(status.historyCount!==tibberHistory.length){const historyResponse=await fetch('./api/tibber/history',{cache:'no-store'});if(historyResponse.ok){const saved=await historyResponse.json();tibberHistory=Array.isArray(saved.samples)?saved.samples:[];}}
  const [priceResponse,sourceResponse]=await Promise.all([fetch('./api/spot-prices',{cache:'no-store'}),fetch('./api/status',{cache:'no-store'})]);if(priceResponse.ok)tibberPrices=await priceResponse.json();if(sourceResponse.ok){const aggregate=await sourceResponse.json();sourceStatuses=Array.isArray(aggregate.sources)?aggregate.sources:[];}
  statusEl.className='tibber-state'+(status.status==='connected'&&!status.stale?' online':' offline');
  statusEl.textContent=status.status==='connected'&&!status.stale?'ANSLUTEN · LIVE':String(status.status||'OKÄND').toUpperCase().replaceAll('_',' ');
  const kw=n=>n!==null&&n!==undefined&&Number.isFinite(Number(n))?powerDisplay(Number(n)):'—';
  $('tibber-power').textContent=live?kw(live.power):'—';
  $('tibber-average').textContent=live?kw(live.averagePower):'—';
  $('tibber-peak').textContent=live?kw(live.maxPower):'—';
  $('tibber-solar').textContent='Ej tillgänglig';
  if(live){
   const when=new Date(live.timestamp).toLocaleString();
   detail.textContent=(status.homeName||'Tibber home')+' · Mätning '+when+' · '+(status.stale?'Den senaste mätningen är äldre än 3 minuter.':'Live-data mottagen.')+' '+(status.historyError||'Data från övriga enheter är ännu inte ansluten.');
  }else detail.textContent=(status.message||'Ingen live-mätning har tagits emot ännu.')+' Välj Demo manuellt för att visa syntetiska exempelvärden.';
  render();
  refreshEnergyNodePanel();
 }catch(error){
  tibberLive=null;
  statusEl.className='tibber-state offline';
  statusEl.textContent='UNAVAILABLE';
  detail.textContent='Kunde inte läsa Tibber-status: '+error.message+' Demokorten nedan visar syntetiska exempelvärden.';
  render();
 }
}

function tibberChart(id,samples,hours=24){
 const el=$(id);el.replaceChildren();
 const end=Date.now(),start=end-hours*3600000,rows=samples.filter(s=>Date.parse(s.timestamp)>=start&&Date.parse(s.timestamp)<=end);
 const keys=[
  {key:'power',label:'Förbrukning (Tibber power)',color:'#ff7a24'},
  {key:'powerProduction',label:'Nätproduktion (A−)',color:'#63a9d8'}
 ].filter(k=>rows.some(s=>Number.isFinite(s[k.key])));
 const values=rows.flatMap(s=>keys.map(k=>s[k.key])).filter(Number.isFinite);
 if(rows.length<2||!values.length){const empty=document.createElement('div');empty.className='empty';empty.textContent=rows.length?'Samlar in fler live-mätvärden till diagrammet.':'Tibber-historik samlas in. Låt Overwatch vara igång.';el.append(empty);return;}
 let min=Math.min(...values),max=Math.max(...values);const spread=max-min;const pad=spread>0?spread*.12:Math.max(Math.abs(max)*.12,1);min-=pad;max+=pad;
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 800 230');svg.setAttribute('role','img');svg.setAttribute('aria-label','Tibbers nätimport och nettoproduktion över tid');
 const add=(tag,attrs,txt)=>{const e=document.createElementNS(ns,tag);Object.entries(attrs).forEach(([k,v])=>e.setAttribute(k,v));if(txt!==undefined)e.textContent=txt;svg.append(e);return e;};
 for(let i=0;i<=3;i++){const y=20+i*58;add('line',{x1:48,x2:780,y1:y,y2:y,stroke:'#35432f'});add('text',{x:2,y:y+4},((max-i*(max-min)/3)/1000).toFixed(1));}
 for(const k of keys){let segment=[],prev=null;const flush=()=>{if(segment.length>1)add('polyline',{points:segment.map(p=>p.join(',')).join(' '),fill:'none',stroke:k.color,'stroke-width':2,'stroke-linejoin':'round'});segment=[];};for(const s of rows){const n=s[k.key],at=Date.parse(s.timestamp);if(!Number.isFinite(n)){flush();prev=null;continue;}if(prev!==null&&at-prev>10*60*1000)flush();segment.push([48+(at-start)/Math.max(1,end-start)*732,20+(max-n)/(max-min)*174]);prev=at;}flush();}
 add('text',{x:48,y:220},new Date(start).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}));add('text',{x:780,y:220,'text-anchor':'end'},new Date(end).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}));
 const legend=document.createElement('div');legend.className='chart-legend';for(const k of keys){if(rows.some(s=>Number.isFinite(s[k.key]))){const item=document.createElement('span');item.textContent='● '+k.label;item.style.color=k.color;legend.append(item);}}
 el.append(legend,svg);
}

function renderPriceChart(){
 const status=$('price-status'),detail=$('price-detail'),chartEl=$('price-chart');
 if(!status||!detail||!chartEl)return;
 const p=tibberPrices;
 if(!p||!Array.isArray(p.prices)||!p.prices.length){
  status.className='tibber-state offline';status.textContent='ELPRIS SAKNAS';
  $('price-current').textContent='—';$('price-low').textContent='—';$('price-high').textContent='—';
  chartEl.replaceChildren();const empty=document.createElement('div');empty.className='empty';empty.textContent=p?.error||'Väntar på Nord Pool-priser för SE3.';chartEl.append(empty);
  detail.textContent='Spotpriser hämtas separat från Tibber Pulse. Priskällan kan vara tillfälligt otillgänglig.';
  return;
 }
 const rows=[...p.prices].sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt));
 const fmt=n=>Number.isFinite(n)?Math.round(n*100)+' öre/kWh':'—';
 $('price-current').textContent=fmt(p.current?.priceSekPerKwh);
 const vals=rows.map(x=>x.priceSekPerKwh).filter(Number.isFinite);
 const negativeRows=rows.filter(x=>Number.isFinite(x.priceSekPerKwh)&&x.priceSekPerKwh<0);
 const alertEl=$('price-alert');
 if(alertEl){if(negativeRows.length){const times=negativeRows.map(x=>new Date(x.startsAt).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}));const unique=[...new Set(times)];alertEl.hidden=false;alertEl.textContent='VARNING · Negativt spotpris! '+negativeRows.length+' kvart(er) under 0 öre/kWh. '+(unique.length<=4?'Gäller kl. '+unique.join(', '):'Första period kl. '+unique[0]+' och sista kl. '+unique[unique.length-1]+'.');}else{alertEl.hidden=true;alertEl.textContent='';}}
 $('price-low').textContent=fmt(p.lowest?.priceSekPerKwh??Math.min(...vals));
 $('price-high').textContent=fmt(p.highest?.priceSekPerKwh??Math.max(...vals));
 status.className='tibber-state'+(p.stale?' offline':' online');
 status.textContent=p.stale?'SPARAT · GAMMALT':'NORD POOL · SE3';
 const first=Date.parse(rows[0].startsAt),last=Date.parse(rows.at(-1).startsAt)+15*60*1000;
 let min=Math.min(...vals),max=Math.max(...vals);const spread=max-min;const pad=spread>0?spread*.12:Math.max(Math.abs(max)*.12,0.02);min-=pad;max+=pad;
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 800 230');svg.setAttribute('role','img');svg.setAttribute('aria-label','Nord Pool SE3 – spotpris per kvart');
 const add=(tag,attrs,txt)=>{const e=document.createElementNS(ns,tag);Object.entries(attrs).forEach(([k,v])=>e.setAttribute(k,v));if(txt!==undefined)e.textContent=txt;svg.append(e);return e;};
 for(let i=0;i<=4;i++){const y=12+i*50;add('line',{x1:40,x2:790,y1:y,y2:y,stroke:'#35432f'});add('text',{x:1,y:y+4},((max-i*(max-min)/4)*100).toFixed(0));}
 let segment=[],prev=null;const flush=()=>{if(segment.length>1)add('polyline',{points:segment.map(q=>q.join(',')).join(' '),fill:'none',stroke:'#ff7a24','stroke-width':3,'stroke-linejoin':'round'});segment=[];};
 for(const item of rows){const n=item.priceSekPerKwh,at=Date.parse(item.startsAt);if(!Number.isFinite(n)){flush();prev=null;continue;}if(prev!==null&&at-prev>20*60*1000)flush();segment.push([40+(at-first)/Math.max(1,last-first)*750,12+(max-n)/(max-min)*200]);prev=at;}flush();
 const now=Date.now(),currentStart=Date.parse(p.current?.startsAt||''),currentItem=rows.find(item=>Number.isFinite(currentStart)&&Date.parse(item.startsAt)===currentStart)||rows.find(item=>{const at=Date.parse(item.startsAt);return Number.isFinite(at)&&now>=at&&now<at+15*60*1000;});
 if(currentItem&&Number.isFinite(currentItem.priceSekPerKwh)){const n=currentItem.priceSekPerKwh,at=Date.parse(currentItem.startsAt),x=40+(at-first)/Math.max(1,last-first)*750,y=12+(max-n)/(max-min)*200,labelW=124,labelH=30,lx=Math.max(50,Math.min(790-labelW,x-labelW/2)),ly=Math.max(3,Math.min(168,y-39));add('line',{x1:x,y1:12,x2:x,y2:212,stroke:'#63a9d8','stroke-width':1.5,'stroke-dasharray':'4 4',opacity:.8});add('circle',{cx:x,cy:y,r:7,fill:'#63a9d8',stroke:'#f3f3ef','stroke-width':2});add('rect',{x:lx,y:ly,width:labelW,height:labelH,rx:6,fill:'#14232d',stroke:'#63a9d8','stroke-width':1.5});add('text',{x:lx+7,y:ly+12,fill:'#8bc9ef','font-size':10,'font-weight':700},'NU · '+fmt(n));add('text',{x:lx+7,y:ly+24,fill:'#f3f3ef','font-size':9},new Date(at).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}));}
 const extrema=[{label:'HÖGST',item:rows.reduce((a,b)=>b.priceSekPerKwh>a.priceSekPerKwh?b:a),color:'#ff9b54'},{label:'LÄGST',item:rows.reduce((a,b)=>b.priceSekPerKwh<a.priceSekPerKwh?b:a),color:'#75c9a5'}];
 for(const point of extrema){const n=point.item.priceSekPerKwh,at=Date.parse(point.item.startsAt),x=40+(at-first)/Math.max(1,last-first)*750,y=12+(max-n)/(max-min)*200,labelW=142,labelH=34,lx=Math.max(50,Math.min(780-labelW,x-labelW/2)),ly=Math.max(3,Math.min(165,y-43)),time=new Date(at).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});add('line',{x1:x,y1:y,x2:x,y2:ly+labelH,stroke:point.color,'stroke-width':1.5,'stroke-dasharray':'3 3'});add('circle',{cx:x,cy:y,r:5,fill:point.color,stroke:'#171a18','stroke-width':2});add('rect',{x:lx,y:ly,width:labelW,height:labelH,rx:6,fill:'#171a18',stroke:point.color,'stroke-width':1.5});add('text',{x:lx+7,y:ly+13,fill:point.color,'font-size':10,'font-weight':700},point.label+' · '+fmt(n));add('text',{x:lx+7,y:ly+26,fill:'#f3f3ef','font-size':10},time);}
 const ticks=[0,6,12,18,24,30,36,42];for(const h of ticks){const x=48+h/Math.max(1,(last-first)/3600000)*732;if(x<=780)add('text',{x,y:225,'text-anchor':'middle'},String((new Date(first+h*3600000)).getHours()).padStart(2,'0')+':00');}
 chartEl.replaceChildren(svg);
 detail.textContent='Elområde SE3 · Nord Pool-spotpris · '+rows.length+' tillgängliga kvartsvärden · uppdaterad '+(p.fetchedAt?new Date(p.fetchedAt).toLocaleString():'okänt')+'. Priset visas i öre/kWh, exklusive moms, Bixias påslag, energiskatt och nätavgifter. Källa: Spotpris.nu.';
}
function renderOverviewSources(){
 const host=$('overview-sources');if(!host)return;host.replaceChildren();
 const labels={Tibber:'Tibber Pulse','myUplink / NIBE':'NIBE F1255','Nord Pool (Spotpris.nu)':'Nord Pool SE3'};
 const states={fresh:['AKTUELL','online'],partial:['DELVIS','offline'],stale:['GAMMAL DATA','offline'],missing:['SAKNAS','offline'],invalid:['OGILTIG','offline']};
 const map=new Map(sourceStatuses.map(s=>[s.provider,s]));
 for(const key of ['Tibber','myUplink / NIBE','Nord Pool (Spotpris.nu)']){
  const item=map.get(key),quality=item?.dataQuality||'missing',[label,cls]=states[quality]||['OKÄND','offline'];
  const row=document.createElement('div');row.className='source-row';
  const name=document.createElement('span');name.textContent=labels[key];
  const badge=document.createElement('span');badge.className='tibber-state '+cls;badge.textContent=label;row.append(name,badge);host.append(row);
 }
 for(const label of ['Huawei','Emaldo','Zaptec']){
  const row=document.createElement('div');row.className='source-row';
  const name=document.createElement('span');name.textContent=label;
  const badge=document.createElement('span');badge.className='tibber-state offline';badge.textContent='INVÄNTAR API';row.append(name,badge);host.append(row);
 }
}
function renderConnectionStatus(){
 const target=$('connection-tibber-status'),detail=$('connection-tibber-detail');
 if(target){const live=Boolean(tibberLive&&tibberLive.latest);target.className='tibber-state'+(live?' online':' offline');target.textContent=live?'ANSLUTEN · LIVE':'NOT ANSLUTEN';}
 if(detail)detail.textContent=tibberLive?'Tibber Pulse tar emot live-data. Historik sparas lokalt.':'Ingen aktuell live-mätning från Tibber just nu.';
 const tapoTarget=$('connection-tapo-status'),tapoDetail=$('connection-tapo-detail');
 if(tapoTarget){const count=tapoStatus?.connectedCount??0,total=tapoStatus?.deviceCount??2,connected=Boolean(tapoStatus?.connected);tapoTarget.className='tibber-state'+(connected?' online':' offline');tapoTarget.textContent=connected?'ANSLUTNA':count+'/'+total+' ANSLUTNA';}
 if(tapoDetail)tapoDetail.textContent=tapoStatus?.lastError||tapoDevices.map(device=>device.name+': '+(device.connected?'ansluten':'frånkopplad')).join(' · ')||'Väntar på lokal status från Tapo-uttagen.';
 const sourceCard=(provider,statusId,detailId)=>{const item=sourceStatuses.find(source=>source.provider===provider),badge=$(statusId),description=$(detailId);if(!badge)return;const quality=item?.dataQuality||'missing',labels={fresh:['AKTUELL','online'],partial:['DELVIS','offline'],stale:['GAMMAL DATA','offline'],missing:['SAKNAS','offline'],invalid:['OGILTIG','offline']};const [label,cls]=labels[quality]||[item?.usable?'AKTUELL':'OKÄND',item?.usable?'online':'offline'];badge.className='tibber-state '+cls;badge.textContent=label;if(description)description.textContent=item?.detail||item?.lastError||(item?.usable?'Verifierad status mottagen.':'Ingen verifierad status tillgänglig.');};
 const groheBadge=$('connection-grohe-status'),groheDetail=$('connection-grohe-detail');if(groheBadge){const connected=Boolean(groheStatus?.connected);groheBadge.className='tibber-state '+(connected?'online':'offline');groheBadge.textContent=connected?'API ANSLUTET':'API EJ ANSLUTET';}if(groheDetail){const deviceState=device=>{const value=Number(device.status?.connection),connection=value===1?'enhet ansluten':value===0?'enhet frånkopplad':'anslutningsstatus okänd',freshness=device.dataFreshness==='fresh'?'färska mätvärden':device.dataFreshness==='stale'?'inaktuella mätvärden':device.dataFreshness==='missing'?'saknar mätvärden':device.dataFreshness==='invalid'?'ogiltig tidsstämpel':'mätstatus okänd';return groheDisplayName(device.name)+': '+connection+' · '+freshness+(device.lastMeasurementAt?' ('+formatTime(device.lastMeasurementAt)+')':'');};const details=groheDevices.map(deviceState);groheDetail.textContent=[groheStatus?.lastError|| (groheStatus?.connected?'API-kontakt verifierad · read-only':'Ingen verifierad API-kontakt.'),...details].join(' · ');}
 sourceCard('Nord Pool (Spotpris.nu)','connection-nordpool-status','connection-nordpool-detail');
}
const eventTypeLabels={connection_lost:'Anslutningen bröts',connection_restored:'Anslutningen återställdes',issue_detected:'Problem upptäckt',issue_resolved:'Problem löst'};
const severityLabels={info:'INFO',warning:'VARNING',error:'FEL',critical:'KRITISKT'};
function renderEventLog(){
 const host=$('event-log-list'),status=$('event-log-status');if(!host||!status)return;
 const source=$('event-log-source')?.value||'',rows=eventLogRows.filter(event=>!source||event.source===source);
 host.replaceChildren();
 if(eventLogLoading)status.textContent='Hämtar händelser…';
 else if(eventLogError)status.textContent='Kunde inte läsa händelseloggen: '+eventLogError;
 else status.textContent=rows.length+' händelser'+(source?' från '+source:'')+' · senaste först';
 if(!rows.length){const empty=document.createElement('div');empty.className='event-log-empty';empty.textContent=eventLogLoading?'Hämtar händelsehistorik…':eventLogError?'Händelsehistoriken är tillfälligt otillgänglig.':'Inga registrerade händelser ännu.';host.append(empty);return;}
 for(const event of rows){
  const item=document.createElement('article');item.className='event-log-item severity-'+(event.severity||'info');
  const top=document.createElement('div');top.className='event-log-item-top';
  const sourceLabel=document.createElement('strong');sourceLabel.textContent=event.source+(event.scope&&event.scope!=='provider'?' · '+event.scope:'');
  const severity=document.createElement('span');severity.className='event-log-severity';severity.textContent=severityLabels[event.severity]||'INFO';
  const time=document.createElement('time');time.dateTime=event.occurredAt||'';time.textContent=event.occurredAt?new Date(event.occurredAt).toLocaleString('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'Okänd tid';
  const message=document.createElement('p');message.textContent=event.message||eventTypeLabels[event.eventType]||event.eventType||'Händelse';
  const type=document.createElement('small');type.textContent=eventTypeLabels[event.eventType]||event.eventType||'Systemhändelse';
  top.append(sourceLabel,severity);item.append(top,message,type,time);host.append(item);
 }
}
async function refreshEventLog(){
 const button=$('event-log-refresh');if(eventLogLoading)return;
 eventLogLoading=true;eventLogError='';if(button)button.disabled=true;renderEventLog();
 try{const response=await fetch('./api/events?limit=100',{cache:'no-store'});const payload=await response.json().catch(()=>({error:'Ogiltigt svar från servern.'}));if(!response.ok)throw new Error(payload.error||'Servern svarade '+response.status+'.');eventLogRows=Array.isArray(payload.events)?payload.events:[];}
 catch(error){eventLogError=error.message||'Okänt fel.';}
 finally{eventLogLoading=false;if(button)button.disabled=false;renderEventLog();}
}
async function ptzRequest(path,body={},method='POST'){
 const response=await fetch('./api/cameras/garage/ptz/'+path,{method,headers:{'Content-Type':'application/json'},body:method==='GET'?undefined:JSON.stringify(body),cache:'no-store'});
 const result=await response.json().catch(()=>({error:'Invalid server response'}));
 if(!response.ok)throw new Error(result.error||'PTZ request failed ('+response.status+')');
 return result;
}
function cameraPtzControls(){
 const panel=document.createElement('details');panel.className='camera-ptz';
 const heading=document.createElement('summary');heading.textContent='Kamerakontroller';panel.append(heading);
 const pad=document.createElement('div');pad.className='ptz-pad';
 for(const [direction,label] of [['up','↑'],['left','←'],['stop','■'],['right','→'],['down','↓']]){
  const button=document.createElement('button');button.type='button';button.className='ptz-button';button.textContent=label;button.setAttribute('aria-label',direction==='stop'?'Stoppa kameran':direction);
  button.addEventListener('click',async()=>{try{if(direction==='stop')await ptzRequest('stop');else await ptzRequest('move',{direction});}catch(error){status.textContent=error.message;status.className='note error';}});
  pad.append(button);
 }
 panel.append(pad);
 const presetRow=document.createElement('div');presetRow.className='ptz-presets';
 const select=document.createElement('select');select.setAttribute('aria-label','Sparade kamerapositioner');select.innerHTML='<option value="">Laddar sparade positioner…</option>';
 const go=document.createElement('button');go.type='button';go.textContent='Gå till';go.addEventListener('click',async()=>{if(!select.value)return;try{await ptzRequest('preset',{token:select.value});status.textContent='Kameran går till vald position.';status.className='note';}catch(error){status.textContent=error.message;status.className='note error';}});
 const remove=document.createElement('button');remove.type='button';remove.textContent='Ta bort';remove.className='ptz-delete';remove.addEventListener('click',async()=>{const token=select.value;if(!token)return;if(!window.confirm('Vill du ta bort den sparade kamerapositionen?'))return;try{await ptzRequest('preset',{token},'DELETE');await loadPresets();status.textContent='Positionen har tagits bort från kameran.';status.className='note';}catch(error){status.textContent=error.message;status.className='note error';}});
 presetRow.append(select,go,remove);panel.append(presetRow);
 const saveRow=document.createElement('div');saveRow.className='ptz-presets';
 const input=document.createElement('input');input.type='text';input.maxLength=32;input.placeholder='Namn på position';input.setAttribute('aria-label','Namn på position');
 const save=document.createElement('button');save.type='button';save.textContent='Spara position';save.addEventListener('click',async()=>{try{if(!input.value.trim())throw new Error('Ange ett namn på positionen.');await ptzRequest('presets',{name:input.value.trim()});input.value='';await loadPresets();status.textContent='Position sparad på kameran.';status.className='note';}catch(error){status.textContent=error.message;status.className='note error';}});
 saveRow.append(input,save);panel.append(saveRow);
 const status=document.createElement('p');status.className='note';status.setAttribute('aria-live','polite');status.textContent='Ansluter till kamerans ONVIF-tjänst…';panel.append(status);
 async function loadPresets(){const result=await ptzRequest('presets',{},'GET');select.replaceChildren();if(!result.presets.length){const option=document.createElement('option');option.value='';option.textContent='Inga sparade positioner';select.append(option);return;}for(const preset of result.presets){const option=document.createElement('option');option.value=preset.token;option.textContent=preset.name;select.append(option);}}
 loadPresets().then(()=>{status.textContent='Kamerakontroller redo.';status.className='note';}).catch(error=>{status.textContent=error.message;status.className='note error';});
 return panel;
}
function cameraPanel(camera,large=false){const el=document.createElement('article');el.className='card camera-tile'+(large?' camera-tile-large':'');const head=document.createElement('div');head.className='heading';const left=document.createElement('div'),eyebrow=document.createElement('div');eyebrow.className='eyebrow';eyebrow.textContent=camera.location||'KAMERA';const title=document.createElement('h2');title.textContent=camera.name;left.append(eyebrow,title);const badge=document.createElement('span');badge.className='tibber-state '+(camera.status==='live-ready'?'online':'offline');badge.textContent=camera.statusLabel;head.append(left,badge);const preview=document.createElement('div');preview.className='camera-preview';if(camera.playerUrl){const frame=document.createElement('iframe');frame.src=camera.playerUrl;frame.title=camera.name+' live video';frame.loading='lazy';frame.allow='autoplay; fullscreen';frame.referrerPolicy='no-referrer';preview.append(frame);}else{preview.textContent='LIVEVIDEO EJ KONFIGURERAD';}const model=document.createElement('p');model.className='note';model.textContent=camera.model+' · '+camera.note;el.append(head,preview,model);if(large&&camera.id==='garage-c520ws')el.append(cameraPtzControls());return el;}
async function refreshCameras(){try{const response=await fetch('./api/cameras',{cache:'no-store'});if(!response.ok)throw new Error('HTTP '+response.status);const result=await response.json(),items=Array.isArray(result.cameras)?result.cameras:[];for(const [id,large] of [['camera-home-grid',false],['camera-page-grid',true]]){const host=$(id);if(host)host.replaceChildren(...items.map(c=>cameraPanel(c,large)));}}catch(error){for(const id of ['camera-home-grid','camera-page-grid']){const host=$(id);if(host){const p=document.createElement('p');p.className='note';p.textContent='Kamerastatus saknas: '+error.message;host.replaceChildren(p);}}}}
function drawGroheDailyChart(id,rows){
 const host=$(id);if(!host)return;host.replaceChildren();
 const data=Array.isArray(rows)?rows.filter(row=>/^\d{4}-\d{2}-\d{2}$/.test(row.date)&&Number.isFinite(Number(row.waterconsumption))):[];
 if(!data.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='Ingen daglig vattenhistorik tillgänglig ännu.';host.append(empty);return;}
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 800 220');svg.setAttribute('role','img');svg.setAttribute('aria-label','Daglig vattenförbrukning i liter');
 const values=data.map(row=>Number(row.waterconsumption)),max=Math.max(1,...values),base=174,barWidth=Math.min(64,520/data.length);
 for(let i=0;i<=3;i++){const y=20+i*48,line=document.createElementNS(ns,'line');line.setAttribute('x1','48');line.setAttribute('x2','780');line.setAttribute('y1',y);line.setAttribute('y2',y);line.setAttribute('stroke','#35432f');svg.append(line);}
 data.forEach((row,index)=>{const x=62+index*(710/data.length)+(710/data.length-barWidth)/2,height=values[index]/max*base,y=base+20-height;const rect=document.createElementNS(ns,'rect');rect.setAttribute('x',x);rect.setAttribute('y',y);rect.setAttribute('width',barWidth);rect.setAttribute('height',Math.max(1,height));rect.setAttribute('rx','4');rect.setAttribute('fill','#2996d6');const title=document.createElementNS(ns,'title');title.textContent=row.date+': '+values[index].toFixed(1)+' L';rect.append(title);svg.append(rect);const label=document.createElementNS(ns,'text');label.setAttribute('x',x+barWidth/2);label.setAttribute('y','210');label.setAttribute('text-anchor','middle');label.textContent=row.date.slice(5);svg.append(label);});
 host.append(svg);
}
const groheNumber=n=>Number.isFinite(Number(n))?new Intl.NumberFormat('sv-SE',{maximumFractionDigits:1}).format(Number(n)):'—';
function renderSceneCallouts(){
 const label=(key,value)=>{const el=document.querySelector('.scene-callout[data-energy-node="'+key+'"] span');if(el)el.textContent=value;};
 const grid=tibberLive?.latest;
 label('grid',grid&&Number.isFinite(grid.power)?'Tibber · '+powerDisplay(grid.power):'Tibber · väntar på live-data');
 const nibeStatus=$('myuplink-status')?.textContent||'';
 label('thermal',nibeStatus==='ANSLUTEN'?'NIBE F1255 · ansluten':nibeStatus==='OTILLGÄNGLIG'?'NIBE F1255 · otillgänglig':'NIBE F1255 · kontrollerar');
 if(groheStatus?.connected){
  const flow=groheSummary?.currentFlowrate;
  const today=groheSummary?.waterTodayLiters;
  const parts=[];
  if(flow!==null&&flow!==undefined&&Number.isFinite(Number(flow)))parts.push(new Intl.NumberFormat('sv-SE',{maximumFractionDigits:1}).format(Number(flow))+' L/min');
  if(today!==null&&today!==undefined&&Number.isFinite(Number(today)))parts.push(new Intl.NumberFormat('sv-SE',{maximumFractionDigits:1}).format(Number(today))+' L idag');
  label('water','GROHE · '+(parts.join(' · ')||'ansluten'));
 }else label('water','GROHE · väntar på anslutning');
}
function renderWaterOverview(){
 if(!$('water-home-status'))return;
 const connected=groheStatus?.connected===true;
 $('water-home-status').className='tibber-state'+(connected?' online':' offline');
 $('water-home-status').textContent=connected?'GROHE ANSLUTEN':'GROHE EJ ANSLUTEN';
 $('water-today-value').textContent=groheSummary?.waterTodayLiters===null||groheSummary?.waterTodayLiters===undefined?'—':groheNumber(groheSummary.waterTodayLiters);
 $('water-current-flow').textContent=groheSummary?.currentFlowrate===null||groheSummary?.currentFlowrate===undefined?'—':groheNumber(groheSummary.currentFlowrate);
 $('water-pressure').textContent=groheSummary?.pressure===null||groheSummary?.pressure===undefined?'—':groheNumber(groheSummary.pressure);
 $('water-last-withdrawal').textContent=groheSummary?.latestWithdrawalLiters===null||groheSummary?.latestWithdrawalLiters===undefined?'—':groheNumber(groheSummary.latestWithdrawalLiters);
 $('water-home-note').textContent=groheSummary?.dailyWaterAvailable
  ?'Dagsförbrukning från GROHE Guard · Senast hämtad '+(groheStatus?.lastSuccessAt?formatTime(groheStatus.lastSuccessAt):'nyss')+'.'
  :groheSummary?.dailyWaterError||'Väntar på daglig vattenhistorik från GROHE Guard.';
 drawGroheDailyChart('water-overview-chart',groheSummary?.dailyWater||[]);
  renderSceneCallouts();
}
function renderGrohePage(){
 if(!$('grohe-page-status'))return;
 const connected=groheStatus?.connected===true;
 $('grohe-page-status').className='tibber-state'+(connected?' online':' offline');
 $('grohe-page-status').textContent=connected?'GROHE ANSLUTEN':'GROHE EJ ANSLUTEN';
 $('grohe-updated').textContent=groheStatus?.lastSuccessAt?'Senast kontakt '+formatTime(groheStatus.lastSuccessAt):'Ingen lyckad hämtning ännu';
 const guard=groheDevices.find(device=>device.kind==='guard'&&Number(device.status?.connection)===1)||groheDevices.find(device=>device.kind==='guard');
 const sense=groheDevices.find(device=>device.kind==='sense'&&Number(device.status?.connection)===1)||groheDevices.find(device=>device.kind==='sense');
 const setState=(id,device)=>{const el=$(id),connection=Number(device?.status?.connection);el.className='tibber-state'+(connection===1?' online':' offline');el.textContent=!device?'SAKNAS':connection===1?'ANSLUTEN':connection===0?'FRÅNKOPPLAD':'STATUS OKÄND';};
 setState('grohe-guard-status',guard);setState('grohe-sense-status',sense);
 $('grohe-guard-name').textContent=groheDisplayName(guard?.name)||'Sense Guard';$('grohe-sense-name').textContent=groheDisplayName(sense?.name)||'Sense';
 const summary=groheSummary||{};
 $('grohe-flowrate').textContent=summary.currentFlowrate===null||summary.currentFlowrate===undefined?'—':groheNumber(summary.currentFlowrate)+' L/min';
 $('grohe-pressure').textContent=summary.pressure===null||summary.pressure===undefined?'—':groheNumber(summary.pressure)+' bar';
 $('grohe-withdrawal').textContent=summary.latestWithdrawalLiters===null||summary.latestWithdrawalLiters===undefined?'—':groheNumber(summary.latestWithdrawalLiters)+' L';
 $('grohe-max-flow').textContent=summary.maxWithdrawalFlowrate===null||summary.maxWithdrawalFlowrate===undefined?'—':groheNumber(summary.maxWithdrawalFlowrate)+' L/min';
 $('grohe-guard-updated').textContent=guard?.lastMeasurementAt?'Senaste mätning '+formatTime(guard.lastMeasurementAt)+' · '+(guard.dataFreshness==='fresh'?'Färska värden':'Mätvärden '+guard.dataFreshness):'Ingen Guard-mätning tillgänglig.';
 $('grohe-sense-temperature').textContent=summary.senseTemperature===null||summary.senseTemperature===undefined?'—':groheNumber(summary.senseTemperature)+' °C';
 $('grohe-sense-humidity').textContent=summary.senseHumidity===null||summary.senseHumidity===undefined?'—':groheNumber(summary.senseHumidity)+' %';
 $('grohe-sense-battery').textContent=summary.senseBattery===null||summary.senseBattery===undefined?'—':groheNumber(summary.senseBattery)+' %';
 $('grohe-sense-notifications').textContent=sense?String(sense.notifications?.length??0):'—';
 $('grohe-sense-updated').textContent=sense?.lastMeasurementAt?'Senaste mätning '+formatTime(sense.lastMeasurementAt)+' · '+(sense.dataFreshness==='fresh'?'Färska värden':'Mätvärden '+sense.dataFreshness):'Ingen Sense-mätning tillgänglig.';
 $('grohe-water-note').textContent=summary.dailyWaterAvailable?'Dagssummor från aktiv GROHE Guard. Äldre och frånkopplade enheter räknas inte med.':summary.dailyWaterError||'Daglig vattenhistorik är ännu inte tillgänglig.';
 drawGroheDailyChart('grohe-daily-chart',summary.dailyWater||[]);
 const inventory=$('grohe-device-table');inventory.replaceChildren();
 if(!groheDevices.length){const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=5;cell.textContent='Inga enheter hittades.';row.append(cell);inventory.append(row);}
 groheDevices.forEach(device=>{const row=document.createElement('tr');const connection=Number(device.status?.connection),connectionLabel=connection===1?'Ansluten':connection===0?'Frånkopplad':'Okänd';const freshnessLabel=device.dataFreshness==='fresh'?'Färska värden':device.dataFreshness==='stale'?'Inaktuella värden':device.dataFreshness==='missing'?'Saknar mätvärden':device.dataFreshness==='invalid'?'Ogiltig tidsstämpel':'Okänt';const values=[groheDisplayName(device.name),device.room,device.kind==='guard'?'Sense Guard':device.kind==='sense'?'Sense':'Okänd',connectionLabel,freshnessLabel+(device.lastMeasurementAt?' · '+formatTime(device.lastMeasurementAt):'')];values.forEach(value=>{const cell=document.createElement('td');cell.textContent=value;row.append(cell);});inventory.append(row);});
 const body=$('grohe-history-table');body.replaceChildren();
 const rows=groheHistory.slice().sort((a,b)=>Date.parse(b.sourceAt)-Date.parse(a.sourceAt)).slice(0,12);
 if(!rows.length){const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=4;cell.textContent='Ingen historik i det valda intervallet.';row.append(cell);body.append(row);}
 rows.forEach(sample=>{const row=document.createElement('tr');[sample.deviceName,sample.parameterName,groheNumber(sample.value)+' '+sample.unit,formatTime(sample.sourceAt)].forEach(value=>{const cell=document.createElement('td');cell.textContent=value;row.append(cell);});body.append(row);});
}
async function refreshGrohe(force=false){
 if(groheRefreshPromise)return groheRefreshPromise;
 if(!force&&Date.now()-groheLastRefreshAt<5*60*1000)return;
 groheRefreshPromise=(async()=>{
  try{
   const response=await fetch('./api/grohe/devices',{cache:'no-store'});
   if(!response.ok)throw new Error('GROHE HTTP '+response.status);
   const result=await response.json();groheStatus=result.status||null;groheDevices=Array.isArray(result.devices)?result.devices:[];groheLastRefreshAt=Date.now();
   const [summaryResponse,historyResponse]=await Promise.all([
    fetch('./api/grohe/summary',{cache:'no-store'}),
    fetch('./api/grohe/history?hours=720',{cache:'no-store'}),
   ]);
   if(summaryResponse.ok)groheSummary=await summaryResponse.json();
   if(historyResponse.ok){const history=await historyResponse.json();groheHistory=Array.isArray(history.samples)?history.samples:[];}
  }catch(error){
   groheLastRefreshAt=Date.now();groheStatus={connected:false,lastError:error.message};groheSummary=groheSummary||null;
  }
  renderWaterOverview();
  renderSceneCallouts();
  renderConnectionStatus();
  if(view==='grohe')renderGrohePage();
 })();
 try{return await groheRefreshPromise;}finally{groheRefreshPromise=null;}
}
const tapoNumber=n=>n!==null&&n!==undefined&&n!==''&&Number.isFinite(Number(n))?new Intl.NumberFormat('sv-SE',{maximumFractionDigits:2}).format(Number(n)):'—';
function renderTapoHistoryChart(host,samples,deviceId,mode){
 host.replaceChildren();
 const selected=samples.filter(sample=>sample.deviceId===deviceId);
 const now=Date.now(),svgNS='http://www.w3.org/2000/svg',svg=document.createElementNS(svgNS,'svg');
 svg.setAttribute('viewBox','0 0 760 190');svg.setAttribute('role','img');
 const element=(tag,attrs={},label)=>{const node=document.createElementNS(svgNS,tag);Object.entries(attrs).forEach(([key,val])=>node.setAttribute(key,String(val)));if(label!==undefined)node.textContent=label;svg.append(node);return node;};
 let points=[];
 if(mode==='power'){
  const cutoff=now-24*3600000;
  points=selected.filter(s=>s.parameterId==='current_power'&&Number.isFinite(Number(s.value))&&Date.parse(s.sourceAt)>=cutoff).sort((a,b)=>Date.parse(a.sourceAt)-Date.parse(b.sourceAt));
  if(!points.length){
   const empty=document.createElement('p');
   empty.className='note';
   empty.textContent='Inte tillräckligt med effektmätningar för en dygnsgraf ännu.';
   host.append(empty);
   return;
  }
  const values=points.map(p=>Number(p.value)),max=Math.max(10,...values)*1.12,first=Date.parse(points[0].sourceAt),last=Date.parse(points.at(-1).sourceAt);
  for(let i=0;i<3;i++){const y=20+i*65;element('line',{x1:42,x2:748,y1:y,y2:y,stroke:'#30343a'});element('text',{x:2,y:y+4},(max*(1-i/2)/1000).toFixed(2)+' kW');}
  const xFor=p=>42+(Date.parse(p.sourceAt)-first)/Math.max(1,last-first)*706;
  const yFor=p=>20+(max-Number(p.value))/max*130;
  const segments=[];
  let segment=[];
  for(const point of points){
   if(segment.length&&Date.parse(point.sourceAt)-Date.parse(segment.at(-1).sourceAt)>3*60*1000){
    segments.push(segment);
    segment=[];
   }
   segment.push(point);
  }
  if(segment.length)segments.push(segment);
  for(const part of segments){
   if(part.length===1){
    const marker=element('circle',{cx:xFor(part[0]),cy:yFor(part[0]),r:3.5,fill:'#ff7a24'});
    const title=document.createElementNS(svgNS,'title');
    title.textContent=formatTime(part[0].sourceAt)+': '+tapoNumber(part[0].value)+' W';
    marker.append(title);
   }else{
    const coords=part.map(p=>[xFor(p),yFor(p)]);
    element('polyline',{points:coords.map(p=>p.join(',')).join(' '),fill:'none',stroke:'#ff7a24','stroke-width':2.5,'stroke-linejoin':'round'});
   }
  }
  element('text',{x:42,y:178},formatTime(points[0].sourceAt));element('text',{x:748,y:178,'text-anchor':'end'},formatTime(points.at(-1).sourceAt));
  svg.setAttribute('aria-label','Effekt senaste 24 timmarna i watt');
 }else{
  const byDay=new Map();
  for(const sample of selected.filter(s=>s.parameterId==='today_energy'&&Number.isFinite(Number(s.value)))){
   const date=new Date(sample.sourceAt);if(!Number.isFinite(date.getTime()))continue;
   const key=date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
   byDay.set(key,Math.max(byDay.get(key)??0,Number(sample.value)));
  }
  points=[...byDay.entries()].sort((a,b)=>a[0].localeCompare(b[0])).slice(-30);
  if(!points.length){const empty=document.createElement('p');empty.className='note';empty.textContent='Daglig energihistorik byggs upp när nya mätningar samlas in.';host.append(empty);return;}
  const max=Math.max(0.1,...points.map(p=>p[1]))*1.15,slot=706/points.length;
  for(let i=0;i<3;i++){const y=20+i*65;element('line',{x1:42,x2:748,y1:y,y2:y,stroke:'#30343a'});element('text',{x:2,y:y+4},(max*(1-i/2)).toFixed(2));}
  points.forEach(([date,kwh],i)=>{const height=kwh/max*130,x=42+i*slot+slot*.12;const bar=element('rect',{x,y:150-height,width:Math.max(2,slot*.76),height,rx:2,fill:'#ff7a24',opacity:.85});const title=document.createElementNS(svgNS,'title');title.textContent=date+': '+tapoNumber(kwh)+' kWh';bar.append(title);if(i===0||i===points.length-1||i%5===0)element('text',{x:x+slot*.35,y:178,'text-anchor':'middle'},date.slice(5));});
  svg.setAttribute('aria-label','Daglig energiförbrukning senaste 30 dagarna i kilowattimmar');
 }
 host.append(svg);
}
function renderTapoPage(){
 const host=$('tapo-device-grid');if(!host)return;
 const devices=Array.isArray(tapoSummary?.devices)?tapoSummary.devices:tapoDevices;
 const connected=devices.filter(device=>device.connected).length;
 const status=$('tapo-page-status');
 if(status){status.className='tibber-state'+(connected===devices.length&&devices.length?' online':' offline');status.textContent=connected+'/'+devices.length+' UTTAG ANSLUTNA';}
 $('tapo-updated').textContent=tapoStatus?.lastSuccessAt?'Senast hämtad '+formatTime(tapoStatus.lastSuccessAt):tapoStatus?.lastError||'Ingen lyckad hämtning ännu';
 host.replaceChildren();
 if(!devices.length){const empty=document.createElement('p');empty.className='note';empty.textContent=tapoStatus?.configured===false?'Ange TAPO_USERNAME och TAPO_PASSWORD i den privata .env-filen och starta om Overwatch.':'Inga Tapo-uttag är tillgängliga ännu.';host.append(empty);}
 for(const device of devices){
  const tile=document.createElement('article');tile.className='card tapo-device-card';
  const head=document.createElement('div');head.className='heading';
  const titleWrap=document.createElement('div'),eyebrow=document.createElement('div');eyebrow.className='eyebrow';eyebrow.textContent=device.model||'TAPO P115';
  const title=document.createElement('h2');title.textContent=device.name;titleWrap.append(eyebrow,title);
  const badge=document.createElement('span');badge.className='tibber-state'+(device.connected?' online':' offline');badge.textContent=device.connected?'ANSLUTEN':'FRÅNKOPPLAD';head.append(titleWrap,badge);tile.append(head);
  const metrics=document.createElement('div');metrics.className='tapo-reading-grid';
  for(const [label,readingValue,unit] of [['Aktuell effekt',device.currentPowerW,'W'],['Energi idag',device.todayEnergyKwh,'kWh'],['Energi denna månad',device.monthEnergyKwh,'kWh']]){
   const item=document.createElement('div'),name=document.createElement('span'),reading=document.createElement('strong'),suffix=document.createElement('small');name.textContent=label;reading.textContent=tapoNumber(readingValue);suffix.textContent=unit;item.append(name,reading,suffix);metrics.append(item);
  }
  tile.append(metrics);
  const meta=document.createElement('p');meta.className='note';meta.textContent=device.ip+' · '+(device.deviceOn===null?'Strömstatus okänd':device.deviceOn?'Uttaget är på':'Uttaget är av')+(device.lastError?' · '+device.lastError:'');
  tile.append(meta);host.append(tile);
 }
 const chartGrid=$('tapo-history-charts');if(chartGrid){chartGrid.replaceChildren();for(const device of devices){const section=document.createElement('article');section.className='card tapo-history-device';const heading=document.createElement('div');heading.className='heading';const title=document.createElement('h2');title.textContent=device.name;heading.append(title);section.append(heading);for(const [mode,label] of [['power','Effekt senaste 24 timmarna'],['daily','Energi per dygn · senaste 30 dagarna']]){const group=document.createElement('div');group.className='tapo-history-chart-block';const caption=document.createElement('p');caption.className='note';caption.textContent=label;const plot=document.createElement('div');plot.className='chart tapo-history-chart';caption.append();group.append(caption,plot);section.append(group);renderTapoHistoryChart(plot,tapoHistory,device.id,mode);}chartGrid.append(section);}}
}
async function refreshTapo(force=false){
 if(tapoRefreshPromise)return tapoRefreshPromise;
 if(!force&&Date.now()-tapoLastRefreshAt<5*60*1000)return;
 tapoRefreshPromise=(async()=>{
  try{
   const response=await fetch('./api/tapo/devices',{cache:'no-store'});if(!response.ok)throw new Error('Tapo HTTP '+response.status);
   const result=await response.json();tapoStatus=result.status||null;tapoDevices=Array.isArray(result.devices)?result.devices:[];tapoLastRefreshAt=Date.now();
   const [summaryResponse,historyResponse]=await Promise.all([fetch('./api/tapo/summary',{cache:'no-store'}),fetch('./api/tapo/history?hours=720',{cache:'no-store'})]);
   if(summaryResponse.ok)tapoSummary=await summaryResponse.json();
   if(historyResponse.ok){const history=await historyResponse.json();tapoHistory=Array.isArray(history.samples)?history.samples:[];}
  }catch(error){tapoLastRefreshAt=Date.now();tapoStatus={connected:false,lastError:error.message};}
  renderTapoPage();renderConnectionStatus();
 })();
 try{return await tapoRefreshPromise;}finally{tapoRefreshPromise=null;}
}
function render(){
 const latest=M.latest(data),v=latest.values,stale=M.age(data)>90000;
 const live=Boolean(tibberLive&&tibberLive.latest);
 const t=live?tibberLive.latest:null;
 const badge=live?'TIBBER LIVE':mode==='demo'?'DEMO · SYNTETISKT':mode==='recorder'?(data.source.toLowerCase().includes('synthetic')?'DEMO · INSPELAD':stale?'INSPELNING · ÄLDRE DATA':'INSPELNING · AKTUELL'):'IMPORTERADE MÄTVÄRDEN';
 text('mode-badge',badge);
 text('dataset-label',live?'Tibber Pulse · direkta livevärden':'Fullständig energibalans är ännu inte tillgänglig');
 text('clock',new Date().toLocaleString(undefined,{weekday:'short',hour:'2-digit',minute:'2-digit'}));
 text('data-time',live?'Senaste Tibber-mätning · '+formatTime(t.timestamp):(mode==='demo'?'Syntetiska exempeldata':'Senaste importerade mätning')+' · '+formatTime(latest.at));
 text('scene-source',live?'TIBBER · LIVE':mode==='demo'?'SYNTETISK DEMO':'INVÄNTAR DATA');
 const sceneGrid=$('scene-grid-value');if(sceneGrid)sceneGrid.textContent=live?'Tibber · '+powerDisplay(t.power):mode==='demo'?'Demo · syntetiskt':'Tibber · väntar på live';
  renderSceneCallouts();
 text('subtitle',C.subtitle||'Husets energi. Samlad och begriplig.');
 renderPriceChart();
 renderConnectionStatus();
 $('scene-source').textContent=live?'TIBBER · LIVE':mode==='demo'?'SYNTETISK DEMO':'INVÄNTAR DATA';
 if(live){
  $('energy-cards').replaceChildren(card('HUSETS FÖRBRUKNING',null,'kW','Vilande · kräver verifierad energibalans.','load'),card('BATTERI · EMALDO',null,'%','Vilande · väntar på verifierad laddnivå och effekt.','battery'),card('ELNÄT · TIBBER',t.power,'W','Tibbers rapporterade nätvärde. Inte hela husets förbrukning.','grid'),card('LADDBOX · ZAPTEC',null,'kW','Vilande · Zaptec Go är ännu inte ansluten.','solar'));
 }else if(mode==='demo'){
  $('energy-cards').replaceChildren(card('DEMO · SOLPRODUKTION',v.solar,'W','Syntetiskt demoexempel – inte en verklig mätning.','solar'),card('DEMO · HUSFÖRBRUKNING',v.siteLoad,'W','Syntetiskt demoexempel – inte en verklig mätning.','load'),card('DEMO · NÄTUTBYTE',v.gridNet,'W','Syntetiskt demoexempel – inte en verklig mätning.','grid'),card('DEMO · BATTERINIVÅ',v.batterySOC,'%','Syntetiskt demoexempel – inte en verklig mätning.','battery'));
 }else{
  $('energy-cards').replaceChildren(card('HUSETS FÖRBRUKNING',null,'kW','Vilande · kräver verifierad energibalans.','load'),card('BATTERI · EMALDO',null,'%','Vilande · väntar på verifierad laddnivå och effekt.','battery'),card('ELNÄT · TIBBER',null,'W','Väntar på aktuell mätning.','grid'),card('LADDBOX · ZAPTEC',null,'kW','Vilande · Zaptec Go är ännu inte ansluten.','solar'));
 }
 const setValue=(id,n)=>{const el=$(id);if(el)el.textContent=Number.isFinite(n)?powerDisplay(n):'—';};
 setValue('balance-grid',live?t.power:null);setValue('balance-solar',null);setValue('balance-battery',null);
 $('balance-status').className='tibber-state offline';$('balance-status').textContent='UNDERLAG SAKNAS';
 $('balance-placeholder').textContent='Total husförbrukning visas först när solproduktion, nätflöde och batteriets effekt finns som färska, tidsmässigt samordnade och verifierade mätvärden.';
 $('balance-load').textContent='Ej tillgänglig';
 const phases=[['l1','currentL1','voltagePhase1'],['l2','currentL2','voltagePhase2'],['l3','currentL3','voltagePhase3']];
 for(const [suffix,currentKey,voltageKey] of phases){
  const current=t&&Number.isFinite(t[currentKey])?t[currentKey]:null,voltage=t&&Number.isFinite(t[voltageKey])?t[voltageKey]:null;
  $('phase-current-'+suffix).textContent=current===null?'—':current.toFixed(1)+' A';
  $('phase-voltage-'+suffix).textContent='Spänning '+(voltage===null?'—':Math.round(voltage)+' V');
 }
 $('phase-updated').textContent=live?'Senast '+formatTime(t.timestamp):'Väntar på mätvärden';
 renderOverviewSources();
 if(mode==='demo'){
  $('thermal-cards').replaceChildren(
   card('VARMVATTEN',v.hotWater,'°C','Syntetiskt demoexempel.','load'),
   card('UTETEMPERATUR',v.outdoor,'°C','Syntetiskt demoexempel.','battery'),
   card('KOMPRESSOR',v.compressor,'Hz','Syntetiskt demoexempel.','solar')
  );
 }else if(nibePoints.length){
  renderNibeCards();
 }else{
  const waiting=nibeLoadState==='loading',empty=nibeLoadState==='empty';
  const label=waiting?'VÄNTAR PÅ NIBE':empty?'SAKNAR NIBE-MÄTVÄRDEN':'NIBE OTILLGÄNGLIG';
  const note=waiting?nibeLoadMessage:empty?'myUplink är anslutet, men returnerade inga mätpunkter.':(nibeLoadMessage||'Kontrollera myUplink-anslutningen under Anslutningar.');
  $('thermal-cards').replaceChildren(card(label,null,'',note,'load'));
 }
 if(view==='overview'){
  if(live){tibberChart('energy-chart',tibberHistory,Number($('overview-range').value));}
  else if(mode==='demo'){chart('energy-chart',['solar','siteLoad'],subset(Number($('overview-range').value)));}
  else{$('energy-chart').replaceChildren();const empty=document.createElement('div');empty.className='empty';empty.textContent='Väntar på riktiga mätvärden från Tibber.';$('energy-chart').append(empty);}
 }
 if(view==='thermal'){
  // The current thermal page uses measurement cards och history dialogs.
  // Legacy chart containers are not present in index.html, so guard this path.
  const compressorChart=$('compressor-chart');
  if(compressorChart){
   if(nibeHistoryRows.length){
    renderNibeHistoryChart('compressor-chart',/compressor.*frequency|kompressor.*frekvens|compressor.*speed|kompressor.*hastighet/i,'Kompressoraktivitet','Hz',COMPRESSOR_FREQUENCY_PARAMETER_ID);
   }else if(live){
    compressorChart.replaceChildren();const empty=document.createElement('div');empty.className='empty';empty.textContent='Väntar på lokalt sparade NIBE-mätvärden.';compressorChart.append(empty);
   }else if(mode==='demo'){
    chart('compressor-chart',['compressor'],subset());
   }else{
    compressorChart.replaceChildren();const empty=document.createElement('div');empty.className='empty';empty.textContent=nibeLoadState==='loading'?'Väntar på verklig NIBE-historik…':'Ingen NIBE-kompressorhistorik finns tillgänglig ännu.';compressorChart.append(empty);
   }
  }
  wireNibeSpecialHistoryCards();
 }
 if(view==='history'){
  const key=$('metric').value;
  if(live){
   $('explore-chart').replaceChildren();
   const empty=document.createElement('div');empty.className='empty';
   tibberChart('explore-chart',tibberHistory,Number($('overview-range').value));
   text('coverage',tibberHistory.length+' locally stored Tibber samples. Sampling interval: 5 minutes.');
   $('samples-table').replaceChildren();
  }else{
   chart('explore-chart',[key],data.samples);
   const n=data.samples.filter(s=>Number.isFinite(s.values[key])).length;
   text('coverage',n+' of '+data.samples.length+' samples contain this reading. Missing values och gaps over 10 minutes break the line. Chart times use your browser’s local timezone.');
   text('table-metric',M.metrics[key].label+' / '+unitLabel(M.metrics[key].unit));
   $('samples-table').replaceChildren();
   data.samples.slice(-12).reverse().forEach(s=>{
    const row=document.createElement('tr');
    [formatTime(s.at),Number.isFinite(s.values[key])?value(s.values[key],M.metrics[key].unit):'Ej tillgänglig'].forEach(t=>{
     const td=document.createElement('td');td.textContent=t;row.append(td);
    });
    $('samples-table').append(row);
   });
  }
 }
}
for(const [key,m] of Object.entries(M.metrics)){const o=document.createElement('option');o.value=key;o.textContent=m.label;$('metric').append(o)}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{location.hash=b.dataset.view});document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>{location.hash=b.dataset.go});window.addEventListener('hashchange',()=>show(location.hash.slice(1)));
$('metric').onchange=render;$('overview-range').onchange=render;
$('demo').onclick=()=>{data=M.demo();mode='demo';message('Demot har återställts. Alla värden är syntetiska.');render()};
$('import').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{if(f.size>2*1024*1024)throw Error('Filen är för stor. Den måste vara mindre än 2 MB.');const next=M.validate(JSON.parse(await f.text()));data=next;mode='import';message('Importerade '+data.samples.length+' mätvärden. De finns kvar i den här fliken; exportera för att spara en kopia.');render()}catch(error){message('Kunde inte importera: '+error.message)}finally{e.target.value=''}};
$('export').onclick=()=>{const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=mode==='demo'?'observatory-synthetic-demo.json':'observatory-readings.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);message('Aktuella mätvärden har exporterats. Kontrollera dina egna mätvärden innan du delar filen.');};
$('recorder').onclick=async()=>{try{if(location.protocol==='file:')throw Error('Starta den lokala servern med npm start och öppna sedan adressen som visas.');const response=await fetch('./api/history',{cache:'no-store'});if(!response.ok)throw Error('Recorder history is unavailable. Start the included local server och recorder; see README.');const next=M.validate(await response.json());data=next;mode='recorder';message('Hämtade local recorder history. Click again to refresh; this is a snapshot.');render()}catch(e){message(e.message)}};
if(C.illustration && !/^(?:https?:|\/\/|data:|javascript:)/i.test(C.illustration))$('house-art').src=C.illustration;
$('house-art').onerror=()=>{$('house-art').onerror=null;$('house-art').src='./assets/starter-house.svg';message('Den anpassade illustrationen kunde inte visas. Standardillustrationen används i stället.')};
function wireEnergySceneNodes(){
 const flow=document.querySelector('.scene'),panel=$('energy-node-detail');
 if(!flow||!panel)return;
 const details={
  solar:{kicker:'SOLCELLER / HUAWEI',title:'Solproduktion',copy:'Huawei FusionSolar är ännu inte anslutet till Overwatch. Produktion visas först när API-åtkomst och mätvärden har verifierats.'},
  home:{kicker:'HUS / ENERGIBALANS',title:'Husets förbrukning',copy:'Total husförbrukning är ännu inte tillgänglig. Den beräknas inte förrän solproduktion, nätflöde och batteriets effekt finns som färska och tidsmässigt samordnade mätvärden.'},
   thermal:{kicker:'VÄRMEPUMP / NIBE F1255',title:'Värmepump',copy:'NIBE F1255 övervakas via myUplink med läsåtkomst. Overwatch hämtar mätvärden automatiskt och skickar inga styrkommandon.'},
  battery:{kicker:'BATTERI / EMALDO',title:'Batterilager',copy:'Emaldo Power Store är identifierat, men API-åtkomst är ännu inte bekräftad. Laddnivå och effekt visas när verifierade mätvärden finns.'},
  grid:{kicker:'TIBBER PULSE / GARAGE',title:'Elmätare och nätanslutning',copy:'Tibber Pulse-mätaren är fysiskt placerad i garaget. Här visas nätets import/export och fasvärden när de finns tillgängliga. Tibbers effekt är inte samma sak som hela husets förbrukning.'},
  charger:{kicker:'LADDBOX / ZAPTEC GO',title:'Elbilsladdning',copy:'Vilande · Zaptec Go är identifierad, men kontokoppling och API-data är inte färdig. Effekt, laddstatus och historik visas när anslutningen är verifierad.'},
  water:{kicker:'VATTEN / GROHE SENSE GUARD',title:'Vattenövervakning',copy:'Vilande i denna översikt · vattenflöde, dygnsförbrukning, tryck, temperatur och läckagestatus visas när GROHE-data kopplas in. Vattenvärden hålls separata från energibalansen.'}
 };
 let pinnedKey=null,hoveredKey=null;
 function close(){panel.hidden=true;flow.querySelectorAll('[data-energy-node]').forEach(b=>b.setAttribute('aria-expanded','false'));}
 function show(key){
  const info=details[key];if(!info)return;
  $('energy-node-kicker').textContent=info.kicker;$('energy-node-title').textContent=info.title;
  let copy=info.copy;
  const measuredAt=tibberLive?.latest?.timestamp;
  if(key==='grid'){
   const status=$('tibber-status')?.textContent||'STATUS OKÄND';
   const power=$('tibber-power')?.textContent||'—';
   const average=$('tibber-average')?.textContent||'—';
   const peak=$('tibber-peak')?.textContent||'—';
   const phases=['l1','l2','l3'].map((phase,i)=>'L'+(i+1)+' '+($('phase-current-'+phase)?.textContent||'—')).join(' · ');
   const measuredText=measuredAt?' Senaste mätning: '+new Date(measuredAt).toLocaleTimeString()+'.':'';
   const production=tibberLive?.latest?.powerProduction;
   const productionText=Number.isFinite(production)?powerDisplay(production):'Saknas';
   copy='Tibber Pulse · '+status+'. Rapporterad förbrukning (power): '+power+'. Netto nätproduktion (A−): '+productionText+'. Medelvärde: '+average+'. Toppeffekt: '+peak+'. Fasströmmar: '+phases+'.'+measuredText+' Import/förbrukning och nettoproduktion visas som separata API-värden; de summeras eller omtolkas inte till husets totala förbrukning.';
  }
  $('energy-node-copy').textContent=copy;
  const metrics=$('energy-node-metrics');
  if(metrics){
   metrics.replaceChildren();
   const addMetric=(label,val)=>{const row=document.createElement('div');row.className='energy-node-metric';const name=document.createElement('span');name.textContent=label;const reading=document.createElement('strong');reading.textContent=val;row.append(name,reading);metrics.append(row);};
   if(key==='grid'){
    addMetric('Förbrukning (Tibber power)',$('tibber-power')?.textContent||'—');
    const production=tibberLive?.latest?.powerProduction;
    addMetric('Netto nätproduktion (A−)',Number.isFinite(production)?powerDisplay(production):'Saknas');
    addMetric('Medelvärde',$('tibber-average')?.textContent||'—');
    addMetric('Toppeffekt',$('tibber-peak')?.textContent||'—');
    for(let i=0;i<3;i++){const phase='l'+(i+1);addMetric('Fas '+(i+1),$('phase-current-'+phase)?.textContent||'—');}
    addMetric('Senaste mätning',measuredAt?new Date(measuredAt).toLocaleTimeString():'Saknas');
   }else if(key==='solar') addMetric('Huawei FusionSolar','Inväntar API-åtkomst');
   else if(key==='battery') addMetric('Emaldo Power Store','Inväntar verifierad API-data');
   else if(key==='home') addMetric('Total förbrukning','Ej beräknad – underlag saknas');
    else if(key==='thermal') addMetric('NIBE F1255',$('myuplink-status')?.textContent||'Status hämtas');
   else if(key==='charger') addMetric('Zaptec Go','Inväntar kontokoppling och API-data');
   else if(key==='water') addMetric('GROHE Sense Guard','Vattenvärden visas separat');
  }
  panel.hidden=false;
  flow.querySelectorAll('[data-energy-node]').forEach(b=>b.setAttribute('aria-expanded',String(b.dataset.energyNode===key)));
 }
 function sync(){const key=pinnedKey||hoveredKey;if(key)show(key);else close();}
 refreshEnergyNodePanel=()=>{if(pinnedKey||hoveredKey)sync();};
 // Bind directly to each marker so both overlay callouts and flow buttons work.
 flow.querySelectorAll('[data-energy-node]').forEach(button=>{
  button.addEventListener('pointerenter',()=>{
   if(pinnedKey)return;
   hoveredKey=button.dataset.energyNode;sync();
  });
  button.addEventListener('pointerleave',event=>{
   if(pinnedKey)return;
   if(!panel.contains(event.relatedTarget)){hoveredKey=null;sync();}
  });
  button.addEventListener('focus',()=>{
   if(!pinnedKey){hoveredKey=button.dataset.energyNode;sync();}
  });
  button.addEventListener('blur',event=>{
   if(pinnedKey)return;
   if(!flow.contains(event.relatedTarget)&&!panel.contains(event.relatedTarget)){hoveredKey=null;sync();}
  });
  button.addEventListener('click',()=>{
   const key=button.dataset.energyNode;
   pinnedKey=pinnedKey===key?null:key;
   hoveredKey=null;sync();
  });
 });
 panel.addEventListener('pointerenter',()=>{if(!pinnedKey&&hoveredKey)show(hoveredKey);});
 panel.addEventListener('pointerleave',event=>{
  if(pinnedKey)return;
  if(!flow.contains(event.relatedTarget)){hoveredKey=null;sync();}
 });
 // Tibber's garage marker also receives a capture-phase fallback. This protects
 // it from nested scene overlays intercepting its normal target events.
 flow.addEventListener('pointerover',event=>{
  const button=event.target.closest?.('[data-energy-node="grid"]');
  if(!button||pinnedKey||button.contains(event.relatedTarget))return;
  hoveredKey='grid';sync();
 },true);
 flow.addEventListener('pointerout',event=>{
  const button=event.target.closest?.('[data-energy-node="grid"]');
  if(!button||pinnedKey||button.contains(event.relatedTarget)||panel.contains(event.relatedTarget))return;
  hoveredKey=null;sync();
 },true);
 flow.addEventListener('click',event=>{
  const button=event.target.closest?.('[data-energy-node="grid"]');
  if(!button)return;
  event.stopPropagation();
  pinnedKey=pinnedKey==='grid'?null:'grid';hoveredKey=null;sync();
 },true);
 $('energy-node-close')?.addEventListener('click',()=>{pinnedKey=null;hoveredKey=null;sync();});
}
$('event-log-refresh')?.addEventListener('click',refreshEventLog);$('event-log-source')?.addEventListener('change',renderEventLog);
wireEnergySceneNodes();show(location.hash.slice(1));refreshTibber();refreshMyUplink();refreshGrohe(true);refreshTapo(true);refreshCameras();setInterval(()=>{if(!document.hidden){render();refreshTibber();refreshMyUplink();refreshGrohe();refreshTapo()}},15000);
