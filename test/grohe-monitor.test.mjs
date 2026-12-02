import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createGroheMonitor} from '../grohe-monitor.mjs';
import {createEventLog} from '../event-log.mjs';

function fixture(){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'overwatch-grohe-monitor-'));
  const dbPath=path.join(root,'data','test.sqlite');
  const now=Date.parse('2026-11-28T12:00:00.000Z');
  const measurementAt='2026-11-28T11:59:00.000Z';
  const grohe={
    status:()=>({configured:true,connected:true,readOnly:true}),
    getDashboard:async()=>({locations:[{id:'private-location-id'}]}),
    getRooms:async()=>[{id:'private-room-id',name:'Kök'}],
    getAppliances:async()=>[
      {appliance_id:'private-sense-id',name:'Mina Sense',type:101},
      {appliance_id:'private-guard-id',name:'Mina Guard',type:103},
    ],
    getDetails:async(_location,_room,id)=>({
      data_latest:{measurement:id==='private-sense-id'
        ?{battery:100,humidity:54,temperature:21.5,timestamp:measurementAt}
        :{flowrate:1.2,pressure:2.1,temperature_guard:18.4,timestamp:measurementAt},
        withdrawals:id==='private-guard-id'?{waterconsumption:2.5,maxflowrate:8.1,starttime:measurementAt,stoptime:measurementAt}:null},
      notifications:id==='private-sense-id'?[{category:20,type:92,timestamp:measurementAt,is_read:false}]:[],
    }),
    getApplianceStatus:async()=>[{type:'connection',value:1},{type:'battery',value:100}],
    getAggregatedData:async()=>({data:{withdrawals:[
      {date:'2026-11-28',waterconsumption:12.5},
      {date:'2026-11-27',waterconsumption:8},
    ]}}),
    close(){},
  };
  return {root,dbPath,now,measurementAt,grohe};
}

test('GROHE refresh stores normalized measurements and returns safe device metadata',async t=>{
  const f=fixture();
  const monitors=[];
  t.after(()=>{for(const item of monitors.reverse())item.close();fs.rmSync(f.root,{recursive:true,force:true});});
  const monitor=createGroheMonitor({root:f.root,dbPath:f.dbPath,grohe:f.grohe,now:()=>f.now});
  monitors.push(monitor);

  const result=await monitor.refresh();
  assert.equal(result.updated,true);
  assert.equal(result.deviceCount,2);
  assert.equal(monitor.getStatus().connected,true);
  assert.equal(monitor.getStatus().readOnly,true);

  const devices=monitor.getDevices();
  assert.deepEqual(devices.map(device=>device.kind),['sense','guard']);
  assert.equal(devices[0].room,'Kök');
  assert.equal(devices[0].notifications[0].type,92);
  assert.equal(devices[0].status.connection,1);

  const serialized=JSON.stringify(devices);
  assert.equal(serialized.includes('private-location-id'),false);
  assert.equal(serialized.includes('private-room-id'),false);
  assert.equal(serialized.includes('private-sense-id'),false);
  assert.equal(serialized.includes('private-guard-id'),false);

  const history=monitor.getHistory(24);
  assert.equal(history.count,8);
  const summary=monitor.getSummary();
  assert.equal(summary.waterTodayLiters,12.5);
  assert.equal(summary.currentFlowrate,1.2);
  assert.equal(summary.pressure,2.1);
  assert.equal(summary.readOnly,true);
  assert.equal(summary.dailyWaterAvailable,true);
  assert.ok(history.samples.some(row=>row.parameterId==='humidity'&&row.value===54&&row.unit==='%'));
  assert.ok(history.samples.some(row=>row.parameterId==='flowrate'&&row.value===1.2&&row.unit==='L/min'));
  assert.ok(history.samples.some(row=>row.parameterId==='withdrawal.waterconsumption'&&row.value===2.5&&row.unit==='L'));
  await monitor.refresh();
  assert.equal(monitor.getHistory(24).count,8,'unchanged provider timestamps are not stored repeatedly');
  assert.equal(history.samples[0].sourceAt,f.measurementAt);

  monitor.close();
  monitors.splice(monitors.indexOf(monitor),1);
  const reopened=createGroheMonitor({root:f.root,dbPath:f.dbPath,grohe:f.grohe,now:()=>f.now});
  monitors.push(reopened);
  await reopened.refresh();
  assert.equal(reopened.getHistory(24).count,8,'deduplication survives a server restart');
});

test('GROHE does not report connected or create history when credentials are absent',async t=>{
  const f=fixture();
  const monitors=[];
  t.after(()=>{for(const item of monitors.reverse())item.close();fs.rmSync(f.root,{recursive:true,force:true});});
  const grohe={...f.grohe,status:()=>({configured:false,connected:false,readOnly:true})};
  const monitor=createGroheMonitor({root:f.root,dbPath:f.dbPath,grohe,now:()=>f.now});
  monitors.push(monitor);

  const result=await monitor.refresh();
  assert.equal(result.updated,false);
  assert.equal(monitor.getStatus().configured,false);
  assert.equal(monitor.getStatus().connected,false);
  assert.equal(monitor.getHistory().count,0);
  assert.equal(fs.existsSync(f.dbPath),false);
});

test('GROHE stale source timestamps are preserved rather than refreshed to poll time',async t=>{
  const f=fixture();
  const monitors=[];
  t.after(()=>{for(const item of monitors.reverse())item.close();fs.rmSync(f.root,{recursive:true,force:true});});
  const old='2026-11-01T00:00:00.000Z';
  const grohe={...f.grohe,getDetails:async()=>({data_latest:{measurement:{
    battery:100,humidity:40,temperature:20,timestamp:old,
  }}})};
  const monitor=createGroheMonitor({root:f.root,dbPath:f.dbPath,grohe,now:()=>f.now});
  monitors.push(monitor);

  await monitor.refresh();
  const sense=monitor.getDevices().find(device=>device.kind==='sense');
  assert.equal(sense.dataFreshness,'stale');
  assert.equal(monitor.getSummary().senseTemperature,null,'stale Sense readings are not shown as current values');
  const history=monitor.getHistory(720);
  assert.equal(history.count,3);
  assert.ok(history.samples.every(row=>row.sourceAt===old));
  assert.ok(history.samples.every(row=>row.receivedAt===new Date(f.now).toISOString()));
});


test('GROHE history excludes disconnected devices while keeping them in device inventory',async t=>{
  const f=fixture();
  const monitors=[];
  t.after(()=>{for(const item of monitors.reverse())item.close();fs.rmSync(f.root,{recursive:true,force:true});});
  const grohe={
    ...f.grohe,
    getAppliances:async()=>[{appliance_id:'old-guard-id',name:'MITT GUARD',type:103}],
    getDetails:async()=>({data_latest:{measurement:{
      flowrate:0,pressure:2.4,temperature_guard:14,timestamp:f.measurementAt,
    }}}),
    getApplianceStatus:async()=>[{type:'connection',value:0}],
  };
  const monitor=createGroheMonitor({root:f.root,dbPath:f.dbPath,grohe,now:()=>f.now});
  monitors.push(monitor);
  await monitor.refresh();
  assert.equal(monitor.getDevices().length,1);
  assert.equal(monitor.getDevices()[0].name,'MITT GUARD');
  assert.equal(monitor.getDevices()[0].status.connection,0);
  assert.equal(monitor.getHistory(24).count,0);
  assert.equal(monitor.getSummary().guardConnected,false);
});


test('GROHE close waits for an active refresh and leaves an injected EventLog open',async t=>{
  const f=fixture();
  const eventLog=createEventLog({dbPath:f.dbPath,now:()=>f.now});
  let release;
  let started;
  const startedPromise=new Promise(resolve=>{started=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  const grohe={...f.grohe,getDashboard:async()=>{started();await gate;return {locations:[]};}};
  const monitor=createGroheMonitor({root:f.root,dbPath:f.dbPath,grohe,now:()=>f.now,eventLog});
  t.after(()=>{eventLog.close();fs.rmSync(f.root,{recursive:true,force:true});});
  const refreshPromise=monitor.refresh();
  await startedPromise;
  let closed=false;
  const closePromise=monitor.close().then(()=>{closed=true;});
  await assert.rejects(monitor.refresh(),/GROHE monitor is closed/);
  await Promise.resolve();
  assert.equal(closed,false,'close waits while the provider refresh is active');
  release();
  await refreshPromise;
  await closePromise;
  assert.doesNotThrow(()=>eventLog.getEvents(),'an injected EventLog remains owned by its caller');
});
