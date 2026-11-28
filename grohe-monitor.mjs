import {createHash} from 'node:crypto';
import path from 'node:path';
import {createGrohe} from './grohe.mjs';
import {createMeasurementStore} from './measurement-store.mjs';

const SOURCE='GROHE';
const MAX_HISTORY_HOURS=24*30;
const METRICS={
  103:{
    flowrate:{name:'Vattenflöde',unit:'L/min'},
    pressure:{name:'Vattentryck',unit:'bar'},
    temperature_guard:{name:'Temperatur i Guard',unit:'°C'},
  },
  101:{
    battery:{name:'Batteri',unit:'%'},
    humidity:{name:'Luftfuktighet',unit:'%'},
    temperature:{name:'Temperatur',unit:'°C'},
  },
};

function deviceKey(locationId,roomId,applianceId){
  return createHash('sha256')
    .update([locationId,roomId,applianceId].map(String).join('\u001f'))
    .digest('hex').slice(0,20);
}

function asStatusMap(values){
  return Object.fromEntries((Array.isArray(values)?values:[])
    .filter(item=>item&&typeof item.type==='string')
    .map(item=>[item.type,item.value??null]));
}

function validMeasurement(value){
  return typeof value==='number'&&Number.isFinite(value);
}

export function createGroheMonitor({
  root=process.cwd(),
  grohe=createGrohe({root}),
  dbPath=process.env.OVERWATCH_DB_PATH
    ?path.resolve(root,process.env.OVERWATCH_DB_PATH)
    :path.join(root,'data','overwatch.sqlite'),
  now=()=>Date.now(),
}={}){
  let store=null;
  let devices=[];
  let lastSuccessAt=null;
  let lastError=null;
  let refreshing=null;

  function getStore(){
    if(!store)store=createMeasurementStore({dbPath,now,retentionDays:30});
    return store;
  }

  async function refresh(){
    if(refreshing)return refreshing;
    refreshing=(async()=>{
      const auth=grohe.status();
      if(!auth.connected){
        lastError=auth.configured?'GROHE is not connected.':'GROHE is not configured.';
        return {updated:false,reason:lastError};
      }

      try{
        const dashboard=await grohe.getDashboard();
        const nextDevices=[];
        const batches=[];
        for(const location of dashboard.locations||[]){
          const rooms=await grohe.getRooms(location.id);
          for(const room of rooms||[]){
            const appliances=await grohe.getAppliances(location.id,room.id);
            for(const appliance of appliances||[]){
              const id=String(appliance.appliance_id??'');
              if(!id)continue;
              const key=deviceKey(location.id,room.id,id);
              let details=null,status=[];
              let deviceError=false;
              try{
                [details,status]=await Promise.all([
                  grohe.getDetails(location.id,room.id,id),
                  grohe.getApplianceStatus(location.id,room.id,id),
                ]);
              }catch{
                deviceError=true;
              }
              const measurement=details?.data_latest?.measurement??null;
              const type=Number(appliance.type);
              const latestAt=typeof measurement?.timestamp==='string'?measurement.timestamp:null;
              const notificationList=Array.isArray(details?.notifications)?details.notifications:[];
              nextDevices.push({
                key,
                name:String(appliance.name||'GROHE-enhet'),
                room:String(room.name||''),
                type,
                kind:type===103?'guard':type===101?'sense':'unknown',
                lastMeasurementAt:latestAt,
                measurementAgeMs:latestAt&&Number.isFinite(Date.parse(latestAt))
                  ?Math.max(0,now()-Date.parse(latestAt)):null,
                status:asStatusMap(status),
                notifications:notificationList.map(item=>({
                  category:item.category??null,
                  type:item.type??null,
                  timestamp:item.timestamp??null,
                  isRead:Boolean(item.is_read),
                })),
                available:!deviceError,
              });

              const definitions=METRICS[type]||{};
              const measurements=[];
              for(const [field,definition] of Object.entries(definitions)){
                const value=measurement?.[field];
                if(!validMeasurement(value)||!latestAt)continue;
                measurements.push({
                  parameterId:field,
                  parameterName:definition.name,
                  value,
                  unit:definition.unit,
                  sourceAt:latestAt,
                });
              }
              if(measurements.length){
                batches.push({deviceId:key,measurements,systemId:''});
              }
            }
          }
        }

        if(batches.length){
          const receivedAt=new Date(now()).toISOString();
          for(const batch of batches){
            getStore().recordBatch({...batch,source:SOURCE,receivedAt});
          }
        }
        devices=nextDevices;
        lastSuccessAt=new Date(now()).toISOString();
        lastError=nextDevices.some(device=>!device.available)
          ?'Some GROHE device details could not be loaded.':null;
        return {updated:true,deviceCount:devices.length,lastSuccessAt};
      }catch(error){
        lastError=error?.message==='GROHE is not connected.'
          ?error.message:'GROHE data could not be refreshed.';
        return {updated:false,reason:lastError};
      }
    })();
    try{return await refreshing;}finally{refreshing=null;}
  }

  function getStatus(){
    const auth=grohe.status();
    const ageMs=lastSuccessAt?Math.max(0,now()-Date.parse(lastSuccessAt)):null;
    return {
      provider:'GROHE',
      configured:Boolean(auth.configured),
      connected:Boolean(auth.connected&&lastSuccessAt&&ageMs<=10*60*1000),
      readOnly:true,
      lastSuccessAt,
      ageMs,
      deviceCount:devices.length,
      lastError,
    };
  }

  function getDevices(){
    return devices.map(device=>({...device}));
  }

  function getHistory(hours=24){
    const boundedHours=Math.max(1,Math.min(MAX_HISTORY_HOURS,Number(hours)||24));
    if(!store)return {source:SOURCE,hours:boundedHours,retentionDays:30,count:0,samples:[]};
    const result=store.getHistory({source:SOURCE,hours:boundedHours,limit:100000});
    const names=new Map(devices.map(device=>[device.key,device.name]));
    return {
      source:SOURCE,
      hours:boundedHours,
      retentionDays:30,
      count:result.count,
      samples:result.samples.map(row=>({
        deviceKey:row.deviceId,
        deviceName:names.get(row.deviceId)||'GROHE-enhet',
        parameterId:row.parameterId,
        parameterName:row.parameterName,
        value:row.value,
        unit:row.unit,
        sourceAt:row.sourceAt,
        receivedAt:row.receivedAt,
      })),
    };
  }

  function close(){
    if(store){store.close();store=null;}
    grohe.close?.();
  }

  return {refresh,getStatus,getDevices,getHistory,close};
}
