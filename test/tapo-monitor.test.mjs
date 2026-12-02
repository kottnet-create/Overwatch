import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createTapoMonitor} from '../tapo-monitor.mjs';
import {createEventLog} from '../event-log.mjs';

function fixture(){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'overwatch-tapo-'));
  const dbPath=path.join(root,'overwatch.sqlite');
  const now=Date.parse('2026-11-28T12:00:00.000Z');
  const calls=[];
  const deviceFactory=async ip=>{
    calls.push(ip);
    return {
      getDeviceInfo:async()=>({device_on:1,overheated:false,fw_ver:'1.2.3',hw_ver:'1.0'}),
      getEnergyUsage:async()=>({current_power:123456,today_energy:2450,month_energy:12345}),
    };
  };
  return {root,dbPath,now,calls,deviceFactory};
}

test('Tapo P115 polling stores normalized power and energy in the shared SQLite history',async t=>{
  const f=fixture();
  const monitor=createTapoMonitor({
    root:f.root,dbPath:f.dbPath,now:()=>f.now,username:'test@example.com',password:'not-a-real-password',
    deviceFactory:f.deviceFactory,
  });
  t.after(()=>{monitor.close();fs.rmSync(f.root,{recursive:true,force:true});});
  const result=await monitor.refresh();
  assert.equal(result.updated,true);
  assert.equal(result.connectedCount,2);
  assert.deepEqual(f.calls,['192.168.20.120','192.168.20.31']);
  assert.equal(monitor.getStatus().connected,true);
  assert.equal(monitor.getStatus().readOnly,true);
  const devices=monitor.getSummary().devices;
  assert.equal(devices[0].name,'Avfuktare i grunden');
  assert.equal(devices[0].currentPowerW,123.456);
  assert.equal(devices[0].todayEnergyKwh,2.45);
  assert.equal(devices[0].monthEnergyKwh,12.345);
  assert.equal(devices[1].name,'Dator');
  const history=monitor.getHistory(24);
  assert.equal(history.count,6);
  assert.ok(history.samples.every(row=>row.unit==='W'||row.unit==='kWh'));
  for(const deviceId of ['tapo-basement-dehumidifier','tapo-computer']){
    const samples=history.samples.filter(row=>row.deviceId===deviceId);
    assert.deepEqual(samples.map(row=>[row.parameterId,row.value,row.unit]),[
      ['current_power',123.456,'W'],
      ['month_energy',12.345,'kWh'],
      ['today_energy',2.45,'kWh'],
    ]);
    assert.ok(samples.every(row=>row.sourceAt==='2026-11-28T12:00:00.000Z'));
    assert.ok(samples.every(row=>row.receivedAt==='2026-11-28T12:00:00.000Z'));
  }
});

test('Tapo reports partial device failures without blocking the other plug',async t=>{
  const f=fixture();
  const monitor=createTapoMonitor({
    root:f.root,dbPath:f.dbPath,now:()=>f.now,username:'test@example.com',password:'not-a-real-password',
    deviceFactory:async ip=>{
      if(ip==='192.168.20.31')throw new Error('Connection refused');
      return {getDeviceInfo:async()=>({device_on:0}),getEnergyUsage:async()=>({current_power:0,today_energy:0,month_energy:0})};
    },
  });
  t.after(()=>{monitor.close();fs.rmSync(f.root,{recursive:true,force:true});});
  const result=await monitor.refresh();
  assert.equal(result.connectedCount,1);
  // Preserve this branch's device order: dehumidifier (.120), then computer (.31).
  assert.equal(monitor.getDevices()[0].connected,true);
  assert.equal(monitor.getDevices()[1].connected,false);
  assert.equal(monitor.getHistory(24).count,3);
});

test('Tapo remains unconfigured and does not create a database without credentials',async t=>{
  const f=fixture();
  const monitor=createTapoMonitor({root:f.root,dbPath:f.dbPath,now:()=>f.now,deviceFactory:f.deviceFactory});
  t.after(()=>{monitor.close();fs.rmSync(f.root,{recursive:true,force:true});});
  const result=await monitor.refresh();
  assert.equal(result.updated,false);
  assert.equal(monitor.getStatus().configured,false);
  assert.equal(monitor.getStatus().readOnly,true);
  assert.equal(fs.existsSync(f.dbPath),false);
});

test('Tapo does not turn missing energy fields into zero measurements',async t=>{
  const f=fixture();
  const monitor=createTapoMonitor({
    root:f.root,dbPath:f.dbPath,now:()=>f.now,username:'test@example.com',password:'not-a-real-password',
    deviceFactory:async()=>({getDeviceInfo:async()=>({device_on:1}),getEnergyUsage:async()=>({
      current_power:null,today_energy:undefined,month_energy:'',
    })}),
  });
  t.after(()=>{monitor.close();fs.rmSync(f.root,{recursive:true,force:true});});
  await monitor.refresh();
  assert.equal(monitor.getHistory(24).count,0);
  assert.equal(monitor.getSummary().devices[0].currentPowerW,null);
  assert.equal(monitor.getSummary().devices[0].todayEnergyKwh,null);
});


test('Tapo close waits for an active refresh and leaves an injected EventLog open',async t=>{
  const f=fixture();
  const eventLog=createEventLog({dbPath:f.dbPath,now:()=>f.now});
  let release;
  let started;
  const startedPromise=new Promise(resolve=>{started=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  const monitor=createTapoMonitor({
    root:f.root,dbPath:f.dbPath,now:()=>f.now,eventLog,
    username:'test@example.com',password:'not-a-real-password',
    deviceFactory:async()=>({
      getDeviceInfo:async()=>{started();await gate;return {device_on:1};},
      getEnergyUsage:async()=>({current_power:1000,today_energy:10,month_energy:20}),
    }),
  });
  t.after(()=>{eventLog.close();fs.rmSync(f.root,{recursive:true,force:true});});
  const refreshPromise=monitor.refresh();
  await startedPromise;
  let closed=false;
  const closePromise=monitor.close().then(()=>{closed=true;});
  await assert.rejects(monitor.refresh(),/Tapo monitor is closed/);
  await Promise.resolve();
  assert.equal(closed,false,'close waits while the device refresh is active');
  release();
  await refreshPromise;
  await closePromise;
  assert.doesNotThrow(()=>eventLog.getEvents(),'an injected EventLog remains owned by its caller');
});
