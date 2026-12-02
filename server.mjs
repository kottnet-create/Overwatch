import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createGo2rtcProcess} from './go2rtc-process.mjs';
import {readHistory} from './history.mjs';
import {createEventLog} from './event-log.mjs';
import {createTibberMonitor} from './tibber.mjs';
import {createNordPoolPrices} from './nordpool-prices.mjs';
import {createMyUplink} from './myuplink.mjs';
import {createNibeHistory} from './nibe-history.mjs';
import {createTapoMonitor} from './tapo-monitor.mjs';
import {createGroheMonitor} from './grohe-monitor.mjs';
import {assessGroheSource} from './grohe-quality.mjs';
import {analyzeWaterSystemLoad} from './water-system-estimator.mjs';
import {findNibePointCandidates} from './nibe-point-diagnostics.mjs';
import {assessTibberSource} from './tibber-quality.mjs';
import {assessNibeSource} from './nibe-quality.mjs';
import {assessNordPoolSource} from './nordpool-quality.mjs';
import {getPublicCameras} from './cameras.mjs';
import {getCameraPtzStatus,getCameraPtzDiagnostics,listCameraPresets,moveCamera,stopCamera,saveCameraPreset,gotoCameraPreset,deleteCameraPreset} from './camera-ptz.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
async function readJsonBody(req){let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw new Error('Request body too large.');}if(!raw)return {};const value=JSON.parse(raw);if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid request body.');return value;}
const routes={'/':'index.html','/index.html':'index.html','/favicon.svg':'favicon.svg','/style.css':'style.css','/app.js':'app.js','/model.js':'model.js','/config.js':'config.js','/assets/starter-house.svg':'assets/starter-house.svg'};
export function createServer({historyFile=path.join(root,'data/history.json'),eventLog:providedEventLog,tibberMonitor=createTibberMonitor(),nordPoolPrices=createNordPoolPrices(),myUplink=createMyUplink({root}),nibeHistory=createNibeHistory({dbPath:process.env.OVERWATCH_DB_PATH?path.resolve(root,process.env.OVERWATCH_DB_PATH):path.join(root,'data','overwatch.sqlite')}),groheMonitor:providedGroheMonitor,tapoMonitor:providedTapoMonitor,autoCollect=false,go2rtcProcess=createGo2rtcProcess({root})}={}){
 const dbPath=process.env.OVERWATCH_DB_PATH?path.resolve(root,process.env.OVERWATCH_DB_PATH):path.join(root,'data','overwatch.sqlite');
 const eventLogInstance=providedEventLog||createEventLog({dbPath});
 const ownsEventLog=!providedEventLog;
 let shutdownStarted=false;
 const groheMonitor=providedGroheMonitor||createGroheMonitor({root,dbPath,eventLog:eventLogInstance});
 const tapoMonitor=providedTapoMonitor||createTapoMonitor({root,dbPath,eventLog:eventLogInstance});
 const server=http.createServer(async(req,res)=>{
  const send=(status,body,type='text/plain; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'self' http://127.0.0.1:1984 http://localhost:1984; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});res.end(req.method==='HEAD'?undefined:body)};
  if(shutdownStarted)return send(503,'Overwatch is shutting down.');
  if(!/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(req.headers.host||''))return send(403,'Local host only.');
  let route;try{route=new URL(req.url,'http://localhost').pathname;}catch{return send(400,'Bad request.');}
  const writeRoutes={POST:new Set(['/api/cameras/garage/ptz/move','/api/cameras/garage/ptz/stop','/api/cameras/garage/ptz/presets','/api/cameras/garage/ptz/preset']),DELETE:new Set(['/api/cameras/garage/ptz/preset'])};
  if(!['GET','HEAD'].includes(req.method)&&!writeRoutes[req.method]?.has(route))return send(405,'Method not allowed.');
  if(req.method!=='GET'&&req.method!=='HEAD'){const origin=req.headers.origin;if(origin&&!/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin))return send(403,'Cross-origin request blocked.');}
  if(route==='/api/status'&&req.method==='GET'){
   try{
    let accountStatus={connected:false};
    try{
     if(typeof myUplink.connectionStatus==='function') accountStatus=await myUplink.connectionStatus();
     else myUplink.status((_status,body)=>{try{accountStatus=JSON.parse(body);}catch{}});
    }catch(error){
     accountStatus={configured:true,connectionState:'error',connectionError:String(error.message||'myUplink connection check failed')};
    }
    const sources=[
     assessTibberSource(tibberMonitor.getStatus()),
     assessNibeSource({accountStatus,latestMeasurements:nibeHistory.getLatest()}),
     assessNordPoolSource(nordPoolPrices.getStatus()),
     assessGroheSource({groheStatus:groheMonitor.getStatus(),devices:groheMonitor.getDevices(),historySamples:groheMonitor.getHistory(24).samples}),
     (()=>{const status=tapoMonitor.getStatus();return {provider:'Tapo',configured:status.configured,connected:status.connected,readOnly:true,usable:status.connected,detail:status.lastError||`${status.connectedCount}/${status.deviceCount} local plugs connected`};})()
    ];
    const counts={usable:sources.filter(source=>source.usable).length,attention:sources.filter(source=>!source.usable).length,total:sources.length};
    return send(200,JSON.stringify({generatedAt:new Date().toISOString(),summary:counts,sources}),'application/json');
   }catch(error){
    console.error('Source status aggregation failed:',error);
    return send(503,JSON.stringify({error:'Source status is temporarily unavailable.'}),'application/json');
   }
  }
  if(route==='/api/tapo/status'&&req.method==='GET')return send(200,JSON.stringify(tapoMonitor.getStatus()),'application/json');
  if(route==='/api/tapo/summary'&&req.method==='GET')return send(200,JSON.stringify(tapoMonitor.getSummary()),'application/json');
  if(route==='/api/tapo/devices'&&req.method==='GET'){const result=await tapoMonitor.refresh();return send(200,JSON.stringify({status:tapoMonitor.getStatus(),devices:tapoMonitor.getDevices(),updated:Boolean(result.updated)}),'application/json');}
  if(route==='/api/tapo/history'&&req.method==='GET'){const requestedHours=Number(new URL(req.url,'http://localhost').searchParams.get('hours')||24);return send(200,JSON.stringify(tapoMonitor.getHistory(Number.isFinite(requestedHours)?requestedHours:24)),'application/json');}
  if(route==='/api/cameras')return send(200,JSON.stringify({cameras:getPublicCameras()}),'application/json');
  if(route==='/api/cameras/garage/ptz/status'&&req.method==='GET')return send(200,JSON.stringify(getCameraPtzStatus()),'application/json');
  if(route==='/api/cameras/garage/ptz/diagnostics'&&req.method==='GET'){try{return send(200,JSON.stringify(await getCameraPtzDiagnostics()),'application/json');}catch(error){console.error('ONVIF PTZ diagnostics failed:',error);return send(503,JSON.stringify({error:error.message}),'application/json');}}
  if(route==='/api/cameras/garage/ptz/presets'&&req.method==='GET'){try{return send(200,JSON.stringify({presets:await listCameraPresets()}),'application/json');}catch(error){return send(503,JSON.stringify({error:error.message}),'application/json');}}
  if(route.startsWith('/api/cameras/garage/ptz/')&&['POST','DELETE'].includes(req.method)){try{const body=await readJsonBody(req);let result;if(route==='/api/cameras/garage/ptz/move'&&req.method==='POST')result=await moveCamera(body.direction);else if(route==='/api/cameras/garage/ptz/stop'&&req.method==='POST')result=await stopCamera();else if(route==='/api/cameras/garage/ptz/presets'&&req.method==='POST')result=await saveCameraPreset(body.name);else if(route==='/api/cameras/garage/ptz/preset'&&req.method==='POST')result=await gotoCameraPreset(body.token);else if(route==='/api/cameras/garage/ptz/preset'&&req.method==='DELETE')result=await deleteCameraPreset(body.token);else return send(404,'Not found.');return send(200,JSON.stringify(result),'application/json');}catch(error){console.error('ONVIF PTZ command failed:',error);return send(400,JSON.stringify({error:error.message}),'application/json');}}
  if(route==='/api/myuplink/connect')return myUplink.connect(req,res,send);
  if(route==='/api/myuplink/callback')return myUplink.callback(req,res,send);
  if(route==='/api/myuplink/status')return myUplink.status(send);
  if(route==='/api/myuplink/systems')return myUplink.systems(send);
  if(route==='/api/myuplink/points')return myUplink.points(send);
  if(route==='/api/myuplink/points/diagnostics'&&req.method==='GET'){
   try{
    if(typeof myUplink.fetchPointData!=='function')return send(503,JSON.stringify({error:'myUplink point discovery is unavailable.'}),'application/json');
    const payload=await myUplink.fetchPointData();
    return send(200,JSON.stringify(findNibePointCandidates(payload)),'application/json');
   }catch(error){return send(502,JSON.stringify({error:'Could not read myUplink point catalogue.',detail:String(error.message||'Unknown error')}),'application/json');}
  }
  if(route==='/api/myuplink/history')return send(200,JSON.stringify(nibeHistory.getHistory(new URL(req.url,'http://localhost').searchParams.get('hours')||24)),'application/json');
  if(route==='/api/myuplink/history/quality'){const requestedHours=Number(new URL(req.url,'http://localhost').searchParams.get('hours')||720);return send(200,JSON.stringify(nibeHistory.getPointStats(Number.isFinite(requestedHours)?requestedHours:720)),'application/json');}
  if(route==='/api/myuplink/history/latest')return send(200,JSON.stringify({stats:nibeHistory.stats(),samples:nibeHistory.getLatest()}),'application/json');
  if(route==='/api/events'&&req.method==='GET'){const query=new URL(req.url,'http://localhost').searchParams;const limit=Number(query.get('limit')||100);const source=query.get('source')||null;return send(200,JSON.stringify({events:eventLogInstance.getEvents({limit,source})}),'application/json');}
  if(route==='/api/history'){try{const data=readHistory(historyFile);return data?send(200,JSON.stringify(data),'application/json'):send(404,'No history yet. Start the recorder first.');}catch{return send(422,'History is invalid or too large. Review the recorder output.');}}
  if(route==='/api/grohe/status'&&req.method==='GET')return send(200,JSON.stringify(groheMonitor.getStatus()),'application/json');
  if(route==='/api/grohe/summary'&&req.method==='GET')return send(200,JSON.stringify(groheMonitor.getSummary?.()||{source:'GROHE',readOnly:true}),'application/json');
  if(route==='/api/grohe/devices'&&req.method==='GET'){const result=await groheMonitor.refresh();return send(200,JSON.stringify({status:groheMonitor.getStatus(),devices:groheMonitor.getDevices(),updated:Boolean(result.updated)}),'application/json');}
  if(route==='/api/grohe/history'&&req.method==='GET'){const hours=Number(new URL(req.url,'http://localhost').searchParams.get('hours')||24);return send(200,JSON.stringify(groheMonitor.getHistory(Number.isFinite(hours)?hours:24)),'application/json');}
  if(route==='/api/estimated-loads/water-system'&&req.method==='GET'){const hours=Number(new URL(req.url,'http://localhost').searchParams.get('hours')||720);const th=tibberMonitor.getHistory();const gh=groheMonitor.getHistory(Math.max(1,Math.min(720,hours)));return send(200,JSON.stringify(analyzeWaterSystemLoad({tibberSamples:th.samples||[],groheSamples:gh.samples||[],hours,now:Date.now()})),'application/json');}
  if(route==='/api/tibber/status')return send(200,JSON.stringify(tibberMonitor.getStatus()),'application/json');
  if(route==='/api/tibber/history')return send(200,JSON.stringify(tibberMonitor.getHistory()),'application/json');
  if(route==='/api/tibber/prices')return send(200,JSON.stringify(tibberMonitor.getPrices()),'application/json');
  if(route==='/api/spot-prices'){
   refreshNordPoolPrices().catch(()=>{});
   return send(200,JSON.stringify(nordPoolPrices.getStatus()),'application/json');
  }
  let name=routes[route];
  // Only local illustration files under public/assets may be served.
  if(!name&&/^\/assets\/[a-zA-Z0-9_-]+\.(?:svg|png|webp|jpg)$/.test(route))name=route.slice(1);
  if(!name)return send(404,'Not found.');
  const file=path.join(root,'public',name);
  try{const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())return send(404,'Not found.');const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};return send(200,fs.readFileSync(file),types[path.extname(file)]);}catch{return send(404,'Not found.');}
 });
 let collectTimer=null,groheTimer=null,tapoTimer=null,retentionTimer=null;
 let collectNibePromise=null,collectGrohePromise=null,collectTapoPromise=null,nordPoolRefreshPromise=null;
 let shutdownPromise=null;
 const refreshNordPoolPrices=()=>{
  if(shutdownStarted)return Promise.resolve();
  if(nordPoolRefreshPromise)return nordPoolRefreshPromise;
  nordPoolRefreshPromise=Promise.resolve().then(()=>nordPoolPrices.refresh()).finally(()=>{nordPoolRefreshPromise=null;});
  return nordPoolRefreshPromise;
 };
 const collectNibe=()=>{
  if(shutdownStarted)return Promise.resolve();
  if(collectNibePromise)return collectNibePromise;
  collectNibePromise=(async()=>{try{const payload=await myUplink.fetchPointData();nibeHistory.record(payload);}catch(error){console.error('NIBE history collection failed:',error.message);}})().finally(()=>{collectNibePromise=null;});
  return collectNibePromise;
 };
 const collectGrohe=()=>{
  if(shutdownStarted)return Promise.resolve();
  if(collectGrohePromise)return collectGrohePromise;
  collectGrohePromise=(async()=>{try{await groheMonitor.refresh();}catch(error){console.error('GROHE history collection failed:',error.message);}})().finally(()=>{collectGrohePromise=null;});
  return collectGrohePromise;
 };
 const collectTapo=()=>{
  if(shutdownStarted)return Promise.resolve();
  if(collectTapoPromise)return collectTapoPromise;
  collectTapoPromise=(async()=>{try{await tapoMonitor.refresh();}catch(error){console.error('Tapo history collection failed:',error.message);}})().finally(()=>{collectTapoPromise=null;});
  return collectTapoPromise;
 };
 retentionTimer=setInterval(()=>{if(shutdownStarted)return;try{nibeHistory.prune();}catch(error){console.error('NIBE history retention cleanup failed:',error.message);}},60*60*1000);
 retentionTimer.unref?.();
 if(autoCollect){
  collectNibe();collectTimer=setInterval(collectNibe,5*60*1000);collectTimer.unref?.();
  collectGrohe();groheTimer=setInterval(collectGrohe,5*60*1000);groheTimer.unref?.();
  collectTapo();tapoTimer=setInterval(collectTapo,60*1000);tapoTimer.unref?.();
 }
 function shutdown(){
  if(shutdownPromise)return shutdownPromise;
  shutdownStarted=true;
  shutdownPromise=(async()=>{
   for(const timer of [collectTimer,groheTimer,tapoTimer,retentionTimer])if(timer)clearInterval(timer);
   collectTimer=groheTimer=tapoTimer=retentionTimer=null;
   let shutdownError=null;
   try{
    if(server.listening)await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
   }catch(error){shutdownError=error;}
   await Promise.all([collectNibePromise,collectGrohePromise,collectTapoPromise,nordPoolRefreshPromise].filter(Boolean).map(p=>p.catch(error=>{shutdownError??=error;})));
   for(const [name,resource] of [['Tibber',tibberMonitor],['myUplink',myUplink],['NIBE history',nibeHistory],['GROHE',groheMonitor],['Tapo',tapoMonitor]]){
    try{await resource.close?.();}catch(error){shutdownError??=error;console.error(name+' shutdown failed:',error);}
   }
   try{await go2rtcProcess.close?.();}catch(error){shutdownError??=error;console.error('go2rtc shutdown failed:',error);}
   if(ownsEventLog){try{eventLogInstance.close();}catch(error){shutdownError??=error;}}
   if(shutdownError)throw shutdownError;
  })();
  return shutdownPromise;
 }
 server.shutdown=shutdown;
 server.on('close',()=>{if(!shutdownStarted)shutdown().catch(error=>console.error('Overwatch shutdown failed:',error));});
 server.on('listening',()=>{try{go2rtcProcess.start?.();}catch(error){console.error('go2rtc startup failed:',error.message);}});
 return server;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const port=Number(process.env.PORT||8780);if(!Number.isInteger(port)||port<1024||port>65535)throw Error('PORT must be between 1024 and 65535.');
 const server=createServer({autoCollect:true});
 const stop=()=>{server.shutdown().catch(error=>{console.error('Overwatch shutdown failed:',error);process.exitCode=1;});};
 process.once('SIGINT',stop);process.once('SIGTERM',stop);
 server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'Port is already in use. Set PORT to a free port.':e.message);process.exitCode=1;});
 server.listen(port,'127.0.0.1',()=>console.log('OVERWATCH: http://127.0.0.1:'+port+' · local only'));
}
