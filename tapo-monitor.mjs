import path from 'node:path';
import {createMeasurementStore} from './measurement-store.mjs';
import {createEventLog} from './event-log.mjs';

const SOURCE='Tapo';
const RETENTION_DAYS=30;
const MAX_HISTORY_HOURS=24*30;
const DEVICES=[
  {id:'tapo-basement-dehumidifier',name:'Avfuktare i grunden',ip:'192.168.20.31',model:'Tapo P115'},
  {id:'tapo-computer',name:'Dator',ip:'192.168.20.120',model:'Tapo P115'},
];

function finite(value){
  if(value===null||value===undefined||value==='')return null;
  const number=typeof value==='number'?value:Number(value);
  return Number.isFinite(number)?number:null;
}

function energyMeasurements(usage){
  const measurements=[];
  // Tapo reports current_power in milliwatts and energy counters in watt-hours.
  const currentPowerMw=finite(usage?.current_power);
  const todayWh=finite(usage?.today_energy);
  const monthWh=finite(usage?.month_energy);
  if(currentPowerMw!==null&&currentPowerMw>=0)measurements.push({
    parameterId:'current_power',parameterName:'Aktuell effekt',value:currentPowerMw/1000,unit:'W',
  });
  if(todayWh!==null&&todayWh>=0)measurements.push({
    parameterId:'today_energy',parameterName:'Energi idag',value:todayWh/1000,unit:'kWh',
  });
  if(monthWh!==null&&monthWh>=0)measurements.push({
    parameterId:'month_energy',parameterName:'Energi denna månad',value:monthWh/1000,unit:'kWh',
  });
  return measurements;
}

export function createTapoMonitor({
  root=process.cwd(),
  username=process.env.TAPO_USERNAME||'',
  password=process.env.TAPO_PASSWORD||'',
  dbPath=process.env.OVERWATCH_DB_PATH
    ?path.resolve(root,process.env.OVERWATCH_DB_PATH)
    :path.join(root,'data','overwatch.sqlite'),
  now=()=>Date.now(),
  deviceFactory,
  eventLog,
}={}){
  let store=null;
  let refreshing=null;
  let closed=false;
  let closing=null;
  let eventLogInstance=eventLog||null;
  const ownsEventLog=!eventLog;
  let lastSuccessAt=null;
  let lastError=null;
  const states=new Map(DEVICES.map(device=>[device.id,{
    ...device,connected:false,deviceOn:null,overheated:null,lastSuccessAt:null,lastError:null,
  }]));

  function getEventLog(){
    if(!eventLogInstance)eventLogInstance=createEventLog({dbPath,now});
    return eventLogInstance;
  }

  function getStore(){
    if(!store)store=createMeasurementStore({dbPath,now,retentionDays:RETENTION_DAYS});
    return store;
  }

  async function connectDevice(ip){
    if(deviceFactory)return deviceFactory(ip);
    const tapo=await import('tp-link-tapo-connect');
    const login=tapo.loginDeviceByIp||tapo.default?.loginDeviceByIp;
    if(typeof login!=='function')throw new Error('Tapo library does not expose loginDeviceByIp.');
    return login(username,password,ip);
  }

  async function refresh(){
    if(closed)throw new Error('Tapo monitor is closed.');
    if(refreshing)return refreshing;
    refreshing=(async()=>{
      if(!username||!password){
        lastError='TAPO_USERNAME and TAPO_PASSWORD are not configured in the private .env file.';
        getEventLog().setIssue({source:SOURCE,scope:'configuration',issueKey:'missing_credentials',active:true,severity:'error',message:'Tapo saknar inloggningsuppgifter i den privata .env-filen.'});
        for(const device of states.values()){
          device.connected=false;device.lastError='Tapo credentials are not configured.';
        }
        return {updated:false,reason:lastError};
      }
      getEventLog().setIssue({source:SOURCE,scope:'configuration',issueKey:'missing_credentials',active:false});
      let successes=0;
      const receivedAt=new Date(now()).toISOString();
      for(const definition of DEVICES){
        const state=states.get(definition.id);
        try{
          const device=await connectDevice(definition.ip);
          // Keep requests sequential: the library shares a local KLAP session per device.
          const info=await device.getDeviceInfo();
          const usage=await device.getEnergyUsage();
          const measurements=energyMeasurements(usage).map(item=>({...item,sourceAt:receivedAt}));
          if(measurements.length){
            getStore().recordBatch({
              source:SOURCE,systemId:'local-home',deviceId:definition.id,measurements,receivedAt,
            });
          }
          state.connected=true;
          getEventLog().setConnectionState({source:SOURCE,scope:definition.id,connected:true,message:`${definition.name} har återanslutit.`});
          state.deviceOn=typeof info?.device_on==='boolean'?info.device_on:
            info?.device_on===1?true:info?.device_on===0?false:null;
          state.overheated=typeof info?.overheated==='boolean'?info.overheated:null;
          state.lastSuccessAt=receivedAt;
          state.lastError=null;
          state.firmware=typeof info?.fw_ver==='string'?info.fw_ver:null;
          state.hardware=typeof info?.hw_ver==='string'?info.hw_ver:null;
          successes++;
        }catch(error){
          state.connected=false;
          state.lastError=String(error?.message||'Tapo device request failed.').slice(0,240);
          getEventLog().setConnectionState({source:SOURCE,scope:definition.id,connected:false,message:`${definition.name} är frånkopplad.`,details:{error:state.lastError}});
        }
      }
      if(successes){
        lastSuccessAt=receivedAt;
        lastError=successes===DEVICES.length?null:'One or more Tapo devices could not be read.';
        getStore().prune();
      }else{
        lastError='No Tapo devices could be reached.';
      }
      return {updated:successes>0,deviceCount:DEVICES.length,connectedCount:successes,lastSuccessAt,reason:lastError};
    })();
    try{return await refreshing;}finally{refreshing=null;}
  }

  function getStatus(){
    const connectedCount=[...states.values()].filter(device=>device.connected).length;
    return {
      provider:SOURCE,configured:Boolean(username&&password),readOnly:true,
      connected:connectedCount===DEVICES.length,connectedCount,deviceCount:DEVICES.length,
      lastSuccessAt,lastError,
    };
  }

  function getDevices(){
    return [...states.values()].map(({id,name,ip,model,connected,deviceOn,overheated,lastSuccessAt:updatedAt,lastError:deviceError,firmware,hardware})=>({
      id,name,ip,model,connected,deviceOn,overheated,lastSuccessAt:updatedAt,lastError:deviceError,firmware,hardware,
    }));
  }

  function getHistory(hours=24){
    const boundedHours=Math.max(1,Math.min(MAX_HISTORY_HOURS,Number(hours)||24));
    if(!store)return {source:SOURCE,hours:boundedHours,retentionDays:RETENTION_DAYS,count:0,samples:[]};
    const names=new Map(DEVICES.map(device=>[device.id,device.name]));
    const result=store.getHistory({source:SOURCE,hours:boundedHours,limit:100000});
    return {
      source:SOURCE,hours:boundedHours,retentionDays:RETENTION_DAYS,count:result.count,
      samples:result.samples.map(row=>({
        deviceId:row.deviceId,deviceName:names.get(row.deviceId)||'Tapo-enhet',
        parameterId:row.parameterId,parameterName:row.parameterName,value:row.value,unit:row.unit,
        sourceAt:row.sourceAt,receivedAt:row.receivedAt,
      })),
    };
  }

  function getSummary(){
    const latest=store?store.getLatest({source:SOURCE,limit:1000}):[];
    const byKey=new Map();
    for(const row of latest){
      const key=row.deviceId+'\\u001f'+row.parameterId;
      const old=byKey.get(key);
      if(!old||Date.parse(row.receivedAt)>Date.parse(old.receivedAt))byKey.set(key,row);
    }
    return {
      source:SOURCE,readOnly:true,
      devices:DEVICES.map(device=>{
        const state=states.get(device.id);
        const get=parameterId=>state.connected?(byKey.get(device.id+'\\u001f'+parameterId)?.value??null):null;
        return {id:device.id,name:device.name,ip:device.ip,model:device.model,connected:state.connected,
          deviceOn:state.deviceOn,overheated:state.overheated,currentPowerW:get('current_power'),
          todayEnergyKwh:get('today_energy'),monthEnergyKwh:get('month_energy'),
          lastSuccessAt:state.lastSuccessAt,lastError:state.lastError};
      }),
    };
  }

  async function close(){
    if(closing)return closing;
    closed=true;
    closing=(async()=>{
      if(refreshing){try{await refreshing;}catch{/* Continue closing resources after a failed refresh. */}}
      if(store){store.close();store=null;}
      if(ownsEventLog&&eventLogInstance){eventLogInstance.close();eventLogInstance=null;}
    })();
    return closing;
  }
  return {refresh,getStatus,getDevices,getHistory,getSummary,close};
}
