import {createHash} from 'node:crypto';
import path from 'node:path';
import {createGrohe} from './grohe.mjs';
import {createMeasurementStore} from './measurement-store.mjs';
import {createEventLog} from './event-log.mjs';

const SOURCE='GROHE';
const MAX_HISTORY_HOURS=24*30;
const FRESHNESS_MAX_AGE={103:30*60*1000,101:48*60*60*1000};
const HISTORY_TIME_ZONE='Europe/Stockholm';

function stockholmDateKey(value){
  const parts=new Intl.DateTimeFormat('en-CA',{
    timeZone:HISTORY_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit',
  }).formatToParts(new Date(value));
  const get=type=>parts.find(part=>part.type===type)?.value;
  return get('year')+'-'+get('month')+'-'+get('day');
}

function stockholmDayStart(value){
  const key=stockholmDateKey(value);
  const [year,month,day]=key.split('-').map(Number);
  const noonUtc=Date.UTC(year,month-1,day,12);
  const zoneName=new Intl.DateTimeFormat('en',{timeZone:HISTORY_TIME_ZONE,timeZoneName:'shortOffset'})
    .formatToParts(new Date(noonUtc)).find(part=>part.type==='timeZoneName')?.value||'GMT+0';
  const match=zoneName.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  const offsetMinutes=match?(Number(match[2])*60+Number(match[3]||0))*(match[1]==='-'?-1:1):0;
  return Date.UTC(year,month-1,day)-offsetMinutes*60*1000;
}
const METRICS={
  103:{
    flowrate:{name:'Vattenflöde',unit:'L/min'},
    pressure:{name:'Vattentryck',unit:'bar'},
    temperature_guard:{name:'Systemtemperatur i Guard',unit:'°C'},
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
  eventLog,
}={}){
  let store=null;
  let devices=[];
  let lastSuccessAt=null;
  let lastError=null;
  let refreshing=null;
  let closed=false;
  let closing=null;
  let lastRecordedSourceAt=null;
  let dailyWater=[];
  let dailyWaterAvailable=false;
  let dailyWaterError=null;
  let eventLogInstance=eventLog||null;
  const ownsEventLog=!eventLog;

  function getEventLog(){
    if(!eventLogInstance){
      eventLogInstance=createEventLog({dbPath,now});
    }
    return eventLogInstance;
  }

  function getStore(){
    if(!store){
      store=createMeasurementStore({dbPath,now,retentionDays:30});
      lastRecordedSourceAt=new Map();
      for(const row of store.getLatest({source:SOURCE,limit:5000})){
        lastRecordedSourceAt.set(row.deviceId+'\u001f'+row.parameterId,row.sourceAt);
      }
    }
    return store;
  }

  async function refresh(){
  	if(closed)throw new Error('GROHE monitor is closed.');
  	if(refreshing)return refreshing;
    refreshing=(async()=>{
      try{
        const auth=grohe.status();
        if(!auth.connected){
          lastError=auth.configured?'GROHE is not connected.':'GROHE is not configured.';
          // Do not create the shared SQLite database merely to record that
          // an unconfigured provider has no credentials.
          if(auth.configured){
            getEventLog().setIssue({
              source:SOURCE,scope:'configuration',issueKey:'credentials',
              active:false,severity:'error',
              message:'GROHE saknar giltig konfiguration eller inloggning.',
            });
            getEventLog().setConnectionState({
              source:SOURCE,scope:'provider',connected:false,
              message:'GROHE-anslutningen har brutits.',
            });
          }
          return {updated:false,reason:lastError};
        }
        getEventLog().setIssue({
          source:SOURCE,scope:'configuration',issueKey:'credentials',active:false,
        });
        const dashboard=await grohe.getDashboard();
        getEventLog().setConnectionState({
          source:SOURCE,scope:'provider',connected:true,
          message:'GROHE-anslutningen har återställts.',
        });
        const nextDevices=[];
        const batches=[];
        const nextDailyWater=[];
        let dailyWaterFetched=false;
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
              getEventLog().setIssue({
                source:SOURCE,scope:key,issueKey:'device_data_unavailable',
                active:deviceError,severity:'warning',
                message:deviceError
                  ?`${String(appliance.name||'GROHE-enhet')} kunde inte hämta enhetsdata.`
                  :`${String(appliance.name||'GROHE-enhet')} hämtar enhetsdata igen.`,
                details:{kind:Number(appliance.type)===103?'guard':Number(appliance.type)===101?'sense':'unknown'},
              });
              const measurement=details?.data_latest?.measurement??null;
              const type=Number(appliance.type);
              const latestAt=typeof measurement?.timestamp==='string'?measurement.timestamp:null;
              const parsedMeasurementAt=latestAt?Date.parse(latestAt):NaN;
              const measurementAgeMs=Number.isFinite(parsedMeasurementAt)?now()-parsedMeasurementAt:null;
              const dataFreshness=measurementAgeMs===null?'missing'
                :measurementAgeMs < -30000?'invalid'
                :measurementAgeMs > (FRESHNESS_MAX_AGE[type]??30*60*1000)?'stale':'fresh';
              const statusMap=asStatusMap(status);
              const connectionValue=Number(statusMap.connection);
              if(connectionValue===0||connectionValue===1){
                const connected=connectionValue===1;
                getEventLog().setConnectionState({
                  source:SOURCE,scope:key,connected,
                  message:connected
                    ?`${String(appliance.name||'GROHE-enhet')} har återanslutit.`
                    :`${String(appliance.name||'GROHE-enhet')} är frånkopplad.`,
                  details:{kind:type===103?'guard':type===101?'sense':'unknown'},
                });
              }
              const notificationList=Array.isArray(details?.notifications)?details.notifications:[];
              if(type===103&&status.some(item=>item?.type==='connection'&&Number(item.value)===1)&&
                typeof grohe.getAggregatedData==='function'){
                try{
                  const todayStart=stockholmDayStart(now());
                  const from=new Date(stockholmDayStart(now()-6*86400000));
                  const aggregate=await grohe.getAggregatedData(location.id,room.id,id,{
                    from,to:new Date(now()),groupBy:'day',
                  });
                  const withdrawals=Array.isArray(aggregate?.data?.withdrawals)?aggregate.data.withdrawals:[];
                  for(const item of withdrawals){
                    const date=typeof item?.date==='string'?item.date.slice(0,10):'';
                    if(/^\d{4}-\d{2}-\d{2}$/.test(date)&&validMeasurement(item.waterconsumption)){
                      nextDailyWater.push({date,waterconsumption:item.waterconsumption});
                    }
                  }
                  dailyWaterFetched=true;
                  dailyWaterError=null;
                }catch{
                  dailyWaterError='GROHE daily water history is temporarily unavailable.';
                }
              }
              nextDevices.push({
                key,
                name:String(appliance.name||'GROHE-enhet'),
                room:String(room.name||''),
                type,
                kind:type===103?'guard':type===101?'sense':'unknown',
                lastMeasurementAt:latestAt,
                measurementAgeMs:measurementAgeMs===null?null:Math.max(0,measurementAgeMs),
                dataFreshness,
                status:statusMap,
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
              const withdrawal=details?.data_latest?.withdrawals;
              const withdrawalAt=withdrawal?.stoptime||withdrawal?.starttime;
              if(type===103&&withdrawalAt&&typeof withdrawalAt==='string'){
                if(validMeasurement(withdrawal.waterconsumption))measurements.push({
                  parameterId:'withdrawal.waterconsumption',
                  parameterName:'Senaste vattenuttag',
                  value:withdrawal.waterconsumption,
                  unit:'L',
                  sourceAt:withdrawalAt,
                });
                if(validMeasurement(withdrawal.maxflowrate))measurements.push({
                  parameterId:'withdrawal.maxflowrate',
                  parameterName:'Maxflöde vid senaste vattenuttag',
                  value:withdrawal.maxflowrate,
                  unit:'L/min',
                  sourceAt:withdrawalAt,
                });
              }
              if(measurements.length){
                if(!lastRecordedSourceAt)getStore();
                const freshMeasurements=measurements.filter(item=>
                  lastRecordedSourceAt?.get(key+'\u001f'+item.parameterId)!==item.sourceAt
                );
                if(freshMeasurements.length)batches.push({deviceId:key,measurements:freshMeasurements,systemId:''});
              }
            }
          }
        }

        if(batches.length){
          const receivedAt=new Date(now()).toISOString();
          const measurementStore=getStore();
          for(const batch of batches){
            measurementStore.recordBatch({...batch,source:SOURCE,receivedAt});
            for(const item of batch.measurements){
              lastRecordedSourceAt.set(batch.deviceId+'\u001f'+item.parameterId,item.sourceAt);
            }
          }
        }
        devices=nextDevices;
        if(dailyWaterFetched){
          const totals=new Map();
          for(const item of nextDailyWater)totals.set(item.date,(totals.get(item.date)||0)+item.waterconsumption);
          const today=stockholmDateKey(now());
          if(!totals.has(today))totals.set(today,0);
          dailyWater=[...totals].map(([date,waterconsumption])=>({date,waterconsumption}))
            .sort((a,b)=>a.date.localeCompare(b.date));
          dailyWaterAvailable=true;
        }
        lastSuccessAt=new Date(now()).toISOString();
        lastError=nextDevices.some(device=>!device.available)
          ?'Some GROHE device details could not be loaded.':null;
        getEventLog().setIssue({
          source:SOURCE,scope:'provider',issueKey:'refresh_failed',active:false,
        });
        return {updated:true,deviceCount:devices.length,lastSuccessAt};
      }catch(error){
        lastError=error?.message==='GROHE is not connected.'
          ?error.message:'GROHE data could not be refreshed.';
        getEventLog().setIssue({
          source:SOURCE,scope:'provider',issueKey:'refresh_failed',active:true,
          severity:'error',message:'GROHE kunde inte uppdatera informationen.',
          details:{error:String(error?.message||'Unknown error').slice(0,300)},
        });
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
    const activeKeys=new Set(devices
      .filter(device=>device.available&&Number(device.status?.connection)===1)
      .map(device=>device.key));
    const result=store.getHistory({source:SOURCE,hours:boundedHours,timeBasis:'sourceAt',limit:100000});
    const names=new Map(devices.map(device=>[device.key,device.name]));
    const samples=result.samples.filter(row=>activeKeys.has(row.deviceId));
    return {
      source:SOURCE,
      hours:boundedHours,
      retentionDays:30,
      count:samples.length,
      samples:samples.map(row=>({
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

  function getSummary(){
    const connectedGuards=devices.filter(device=>device.kind==='guard'&&device.available&&
      Number(device.status?.connection)===1);
    const connectedSenses=devices.filter(device=>device.kind==='sense'&&device.available&&
      Number(device.status?.connection)===1);
    const activeGuards=connectedGuards.filter(device=>device.dataFreshness==='fresh');
    const activeSenses=connectedSenses.filter(device=>device.dataFreshness==='fresh');
    const latestRows=store?store.getLatest({source:SOURCE,limit:5000}):[];
    const guardKeys=new Set(activeGuards.map(device=>device.key));
    const senseKeys=new Set(activeSenses.map(device=>device.key));
    const latestByPoint=new Map();
    for(const row of latestRows){
      if(!guardKeys.has(row.deviceId)&&!senseKeys.has(row.deviceId))continue;
      const key=row.deviceId+'\\u001f'+row.parameterId;
      const previous=latestByPoint.get(key);
      if(!previous||Date.parse(row.sourceAt)>=Date.parse(previous.sourceAt))latestByPoint.set(key,row);
    }
    const latestValue=(keys,parameterId)=>{
      const rows=[...latestByPoint.values()].filter(row=>keys.has(row.deviceId)&&row.parameterId===parameterId);
      rows.sort((a,b)=>Date.parse(b.sourceAt)-Date.parse(a.sourceAt));
      return rows[0]?.value??null;
    };
    const guardKeysSet=new Set(activeGuards.map(device=>device.key));
    const senseKeysSet=new Set(activeSenses.map(device=>device.key));
    const today=stockholmDateKey(now());
    const todayEntry=dailyWater.find(item=>item.date===today);
    return {
      source:SOURCE,
      readOnly:true,
      timeZone:HISTORY_TIME_ZONE,
      today,
      waterTodayLiters:dailyWaterAvailable?(todayEntry?.waterconsumption??0):null,
      dailyWater:dailyWater.slice(-7),
      dailyWaterAvailable,
      dailyWaterError,
      currentFlowrate:latestValue(guardKeysSet,'flowrate'),
      pressure:latestValue(guardKeysSet,'pressure'),
      latestWithdrawalLiters:latestValue(guardKeysSet,'withdrawal.waterconsumption'),
      maxWithdrawalFlowrate:latestValue(guardKeysSet,'withdrawal.maxflowrate'),
      senseTemperature:latestValue(senseKeysSet,'temperature'),
      senseHumidity:latestValue(senseKeysSet,'humidity'),
      senseBattery:latestValue(senseKeysSet,'battery'),
      guardConnected:connectedGuards.length>0,
      senseConnected:connectedSenses.length>0,
    };
  }

  async function close(){
    if(closing)return closing;

    closed=true;

    closing=(async()=>{
      if(refreshing){
        try{
          await refreshing;
        }catch{
          // Stäng resurserna även om uppdateringen misslyckades.
        }
      }

      if(store){
        store.close();
        store=null;
      }

      if(ownsEventLog&&eventLogInstance){
        eventLogInstance.close();
        eventLogInstance=null;
      }

      await grohe.close?.();
    })();
  return closing;
}

return {refresh,getStatus,getDevices,getHistory,getSummary,close};
}
