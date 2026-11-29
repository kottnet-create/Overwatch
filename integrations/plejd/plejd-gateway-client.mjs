import WebSocket from 'ws';
import {decodePlejdGatewayFrame} from './plejd-gateway-codec.mjs';

const MAX_DIAGNOSTICS=50;
const SAFE_CONTROL_TYPES=new Set(['MeshStateReply','Pong']);
const safeControlType=value=>SAFE_CONTROL_TYPES.has(value)?value:null;
function inspectIncomingFrame(raw,at,decoded) {
  const entry={at,topic:null,controlType:null,index:null,command:null,decodedType:decoded?.type??null,address:null,on:null,level:null,statesCount:null,ignoredReason:null};
  let frame;
  try{frame=JSON.parse(raw.toString());}catch{entry.ignoredReason='invalid-frame-json';return entry;}
  const topics=Array.isArray(frame?.topic)?frame.topic:[frame?.topic];
  entry.topic=topics.find(topic=>TOPICS.includes(topic))||'other';
  if(typeof frame?.data!=='string'){entry.ignoredReason='missing-data';return entry;}
  let inner;
  try{inner=JSON.parse(Buffer.from(frame.data,'base64').toString('utf8'));}catch{entry.ignoredReason='invalid-inner-json';return entry;}
  if(!inner||typeof inner!=='object'||Array.isArray(inner)){entry.ignoredReason='invalid-inner-payload';return entry;}
  entry.controlType=safeControlType(inner.controlType);
  if(Number.isInteger(inner.index)&&inner.index>=0&&inner.index<=255)entry.index=inner.index;
  if(typeof inner.raw==='string'&&/^[A-Za-z0-9+/]*={0,2}$/.test(inner.raw)){
    const packet=Buffer.from(inner.raw,'base64');
    if(packet.length===23&&packet.toString('base64')===inner.raw)entry.command='0x'+(((packet[2]<<8)|packet[1]).toString(16).padStart(4,'0'));
  }
  if(decoded?.type==='outputState'){
    entry.address=decoded.state.address;entry.on=decoded.state.on;entry.level=decoded.state.level;
  }else if(decoded?.type==='snapshot')entry.statesCount=decoded.states.length;
  else if(decoded?.type!=='pong')entry.ignoredReason='unsupported-or-malformed-message';
  return entry;
}

const DEFAULT_URL='wss://ws-ie.api.plejd.cloud';
const TOPICS=['control.out','mesh.out'];
const MIN_RECONNECT_MS=1000;
const MAX_RECONNECT_MS=30000;
const PING_INTERVAL_MS=60000;
const PONG_TIMEOUT_MS=10000;
const encode=value=>Buffer.from(JSON.stringify(value),'utf8').toString('base64');

function safeHandshakeDiagnostic(response,body) {
  const allowedHeaders=['content-type','server','date','cf-ray','x-request-id','retry-after'];
  const headers={};
  for(const name of allowedHeaders) {
    const value=response.headers?.[name];
    if(typeof value==='string'&&value.length<=200)headers[name]=value;
  }
  const safeBody=String(body||'')
    .replace(/[\\r\\n\\t]+/g,' ')
    .replace(/Bearer\\s+[A-Za-z0-9._~+\\/-]+=*/gi,'Bearer [REDACTED]')
    .replace(/("(?:sessionToken|token|password|authorization|clientSecret)"\\s*:\\s*")[^"]*/gi,'$1[REDACTED]')
    .replace(/([?&](?:token|sessionToken|password)=)[^&\\s]*/gi,'$1[REDACTED]')
    .slice(0,1200);
  return `WebSocket handshake rejected (HTTP ${response.statusCode||'unknown'}); headers=${JSON.stringify(headers)}; body=${safeBody||'[empty]'}`;
}

export function createPlejdGatewayClient({
  getConnectionInfo,
  onStates=()=>{},
  WebSocketImpl=WebSocket,
  url=DEFAULT_URL,
  reconnectMinMs=MIN_RECONNECT_MS,
  reconnectMaxMs=MAX_RECONNECT_MS,
  pingIntervalMs=PING_INTERVAL_MS,
  pongTimeoutMs=PONG_TIMEOUT_MS,
  now=()=>new Date().toISOString(),
}={}) {
  if(typeof getConnectionInfo!=='function') throw new TypeError('getConnectionInfo must be a function.');
  let socket=null, stopped=true, reconnectTimer=null, pingTimer=null, pongTimer=null;
  let reconnectDelay=reconnectMinMs, connecting=false;
  let status={connected:false,lastMessageAt:null,lastSnapshotAt:null,lastError:null};
  const states=new Map();
  const diagnostics=[];
  const recordDiagnostic=entry=>{diagnostics.push(entry);if(diagnostics.length>MAX_DIAGNOSTICS)diagnostics.shift();};
  const publishStatus=()=>onStates([...states.values()].map(item=>({...item})),{...status});
  const clearTimers=()=>{
    if(reconnectTimer)clearTimeout(reconnectTimer);
    if(pingTimer)clearInterval(pingTimer);
    if(pongTimer)clearTimeout(pongTimer);
    reconnectTimer=pingTimer=pongTimer=null;
  };
  const send=(topic,inner)=>{
    if(!socket||socket.readyState!==WebSocketImpl.OPEN)throw new Error('Plejd gateway is not connected.');
    socket.send(JSON.stringify({op:'publish',data:encode(inner),topic:[topic]}));
  };
  const scheduleReconnect=()=>{
    if(stopped||reconnectTimer)return;
    const delay=reconnectDelay;
    reconnectDelay=Math.min(reconnectMaxMs,Math.max(reconnectMinMs,reconnectDelay*2));
    reconnectTimer=setTimeout(()=>{reconnectTimer=null;connect().catch(()=>{});},delay);
    reconnectTimer.unref?.();
  };
  const disconnect=error=>{
    clearTimers();
    socket=null;
    status={...status,connected:false,lastError:error?String(error.message||'Plejd gateway disconnected.'):status.lastError};
    publishStatus();
    scheduleReconnect();
  };
  const connect=async()=>{
    if(stopped||connecting||socket)return;
    connecting=true;
    try{
      const info=await getConnectionInfo();
      if(stopped)return;
      if(!info?.sessionToken||!info?.siteId||!info?.resourceSetId||!info?.clientId)
        throw new Error('Plejd gateway connection information is incomplete.');
      const ws=new WebSocketImpl(url,{headers:{
        'Client-Type':'app',
        Authorization:'Bearer '+info.sessionToken,
        'Site-ID':info.siteId,
        'Resource-Set-ID':info.resourceSetId,
        'Client-ID':info.clientId,
      },handshakeTimeout:12000});
      socket=ws;
      ws.on('open',()=>{
        if(socket!==ws)return;
        reconnectDelay=reconnectMinMs;
        status={...status,connected:true,lastError:null};
        for(const topic of TOPICS)ws.send(JSON.stringify({op:'subscribe',topic:[topic]}));
        ws.send(JSON.stringify({op:'publish',data:encode({controlType:'MeshStateRequest'}),topic:['control.in']}));
        pingTimer=setInterval(()=>{
          if(socket!==ws||ws.readyState!==WebSocketImpl.OPEN)return;
          try{
            send('control.in',{controlType:'Ping'});
            if(pongTimer)clearTimeout(pongTimer);
            pongTimer=setTimeout(()=>{if(socket===ws)ws.close(4000,'Plejd gateway pong timeout');},pongTimeoutMs);
            pongTimer.unref?.();
          }catch(error){ws.close(4001,'Plejd gateway ping failed');}
        },pingIntervalMs);
        pingTimer.unref?.();
        publishStatus();
      });
      ws.on('message',raw=>{
        if(socket!==ws)return;
        status={...status,lastMessageAt:now()};
        let decoded=null;
        try{decoded=decodePlejdGatewayFrame(raw.toString());}catch{}
        recordDiagnostic(inspectIncomingFrame(raw,now(),decoded));
        if(!decoded)return;
        if(decoded.type==='pong'){
          if(pongTimer)clearTimeout(pongTimer);
          pongTimer=null;
          return;
        }
        if(decoded.type==='snapshot'){
          for(const state of decoded.states)states.set(state.address,state);
          status={...status,lastSnapshotAt:now(),lastError:null};
          publishStatus();
          return;
        }
        if(decoded.type==='outputState'){
          const previous=states.get(decoded.state.address);
          const next={...decoded.state};
          if(next.level===null&&previous)next.level=previous.level;
          states.set(next.address,next);
          publishStatus();
        }
      });
      let handshakeRejected=false;
      ws.on('unexpected-response',(request,response)=>{
        handshakeRejected=true;
        const chunks=[];
        let size=0;
        response.on('data',chunk=>{
          if(size>=4096)return;
          const part=Buffer.from(chunk).subarray(0,4096-size);
          chunks.push(part);size+=part.length;
        });
        response.on('end',()=>{
          if(socket!==ws)return;
          status={...status,connected:false,lastError:safeHandshakeDiagnostic(response,Buffer.concat(chunks).toString('utf8'))};
          publishStatus();
          ws.terminate();
        });
        response.on('error',error=>{
          if(socket!==ws)return;
          status={...status,connected:false,lastError:`WebSocket handshake response could not be read: ${String(error?.message||'unknown error')}`};
          publishStatus();
          ws.terminate();
        });
        response.resume?.();
      });
      ws.on('error',error=>{
        // ws emits a generic error when terminate() is called after an HTTP
        // handshake rejection. Preserve the more useful HTTP diagnostic.
        if(socket===ws&&!handshakeRejected)
          status={...status,lastError:String(error?.message||'Plejd gateway WebSocket error.')};
      });
      ws.on('close',()=>{if(socket===ws)disconnect();});
    }catch(error){
      status={...status,connected:false,lastError:String(error?.message||'Plejd gateway connection failed.')};
      publishStatus();
      scheduleReconnect();
    }finally{connecting=false;}
  };
  return {
    start(){if(!stopped)return;stopped=false;connect().catch(()=>{});},
    stop(){
      stopped=true;clearTimers();
      const ws=socket;socket=null;
      if(ws&&ws.readyState<WebSocketImpl.CLOSING)ws.close(1000,'Overwatch shutdown');
      status={...status,connected:false};
      publishStatus();
    },
    getStatus:()=>({...status,connected:Boolean(socket&&socket.readyState===WebSocketImpl.OPEN)}),
    getStates:()=>[...states.values()].map(item=>({...item})),
    getDiagnostics:()=>diagnostics.map(item=>({...item})),
  };
}
