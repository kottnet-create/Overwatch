import {assessReadingQuality} from './data-quality.mjs';

const GUARD_MAX_AGE_MS=30*60*1000;
const SENSE_MAX_AGE_MS=48*60*60*1000;
const CONNECTION_MAX_AGE_MS=10*60*1000;

export function assessGroheSource({
  groheStatus={},
  devices=[],
  historySamples=[],
  now=Date.now(),
}={}){
  const configured=groheStatus.configured===true;
  const lastSuccessAt=groheStatus.lastSuccessAt||null;
  const connectionAgeMs=lastSuccessAt?now-Date.parse(lastSuccessAt):null;
  const connectionFresh=Number.isFinite(connectionAgeMs)&&connectionAgeMs>=0&&connectionAgeMs<=CONNECTION_MAX_AGE_MS;
  const connection=groheStatus.connected===true?'connected'
    :!configured?'not_configured'
    :groheStatus.lastError?'error':'unknown';

  const kinds=new Map((Array.isArray(devices)?devices:[]).map(device=>[device.key,device.kind]));
  const newestByPoint=new Map();
  for(const sample of Array.isArray(historySamples)?historySamples:[]){
    const key=String(sample?.deviceKey||'')+'\u001f'+String(sample?.parameterId||'');
    if(!sample?.deviceKey||!sample?.parameterId)continue;
    const previous=newestByPoint.get(key);
    const received=Date.parse(sample.receivedAt||'');
    const previousReceived=Date.parse(previous?.receivedAt||'');
    if(!previous||(Number.isFinite(received)&&(!Number.isFinite(previousReceived)||received>=previousReceived))){
      newestByPoint.set(key,sample);
    }
  }

  const readings=[...newestByPoint.values()].map(sample=>{
    const kind=kinds.get(sample.deviceKey);
    const quality=assessReadingQuality({
      value:sample.value,
      unit:sample.unit,
      source:'GROHE',
      sourceAt:sample.sourceAt,
      receivedAt:sample.receivedAt,
    },{
      now,
      maxAgeMs:kind==='sense'?SENSE_MAX_AGE_MS:GUARD_MAX_AGE_MS,
    });
    return {
      deviceKey:sample.deviceKey,
      deviceName:sample.deviceName||null,
      deviceKind:kind||'unknown',
      parameterId:sample.parameterId,
      parameterName:sample.parameterName,
      unit:sample.unit,
      quality:quality.quality,
      reason:quality.reason,
      sourceAgeMs:quality.sourceAgeMs??null,
      receivedAgeMs:quality.receivedAgeMs??null,
    };
  });

  const counts=readings.reduce((acc,item)=>{
    acc[item.quality]=(acc[item.quality]||0)+1;
    return acc;
  },{fresh:0,stale:0,invalid:0,missing:0});
  const categories=Object.keys(counts).filter(key=>counts[key]>0);
  const dataQuality=!readings.length?'missing':categories.length===1?categories[0]:'partial';

  return {
    provider:'GROHE Sense / Guard',
    configured,
    connection,
    connectionFreshness:lastSuccessAt?(connectionFresh?'fresh':connectionAgeMs>CONNECTION_MAX_AGE_MS?'stale':'invalid'):'unknown',
    lastSuccessAt,
    connectionAgeMs:Number.isFinite(connectionAgeMs)?Math.max(0,connectionAgeMs):null,
    dataQuality,
    usable:connection==='connected'&&connectionFresh&&counts.fresh>0,
    reason:connection!=='connected'?(configured?'grohe_connection_not_verified':'grohe_not_configured')
      :!connectionFresh?'grohe_connection_status_stale'
      :counts.fresh===0?'no_fresh_grohe_measurements':null,
    deviceCount:Array.isArray(devices)?devices.length:0,
    readingCount:readings.length,
    counts,
    readings,
  };
}
