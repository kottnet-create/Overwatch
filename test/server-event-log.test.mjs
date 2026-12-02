import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createServer} from '../server.mjs';
import {createEventLog} from '../event-log.mjs';
import {createGroheMonitor} from '../grohe-monitor.mjs';
import {createTapoMonitor} from '../tapo-monitor.mjs';

test('server shares one external event log between GROHE and Tapo',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'overwatch-server-events-'));
  const dbPath=path.join(root,'data','test.sqlite');
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));

  const eventLog=createEventLog({dbPath});
  const groheMonitor=createGroheMonitor({
    root,
    eventLog,
    grohe:{
      status:()=>({configured:true,connected:false}),
      close(){},
    },
  });
  const tapoMonitor=createTapoMonitor({
    root,
    username:'test-user',
    password:'test-password',
    deviceFactory:async()=>{throw new Error('Mock Tapo device unavailable.');},
    eventLog,
  });

  const tibberMonitor={
    getStatus:()=>({configured:false}),
    getHistory:()=>({}),
    getPrices:()=>({}),
    close(){},
  };
  const nordPoolPrices={
    getStatus:()=>({prices:[]}),
    refresh:async()=>({}),
  };
  const myUplink={
    status:callback=>callback(200,'{"connected":false}'),
    close(){},
  };
  const nibeHistory={
    getLatest:()=>[],
    close(){},
  };

  const server=createServer({
    eventLog,
    groheMonitor,
    tapoMonitor,
    tibberMonitor,
    nordPoolPrices,
    myUplink,
    nibeHistory,
    autoCollect:false,
  });

  await groheMonitor.refresh();
  await tapoMonitor.refresh();

  const events=eventLog.getEvents();

  assert.ok(events.some(event=>event.source==='GROHE'));
  assert.ok(events.some(event=>event.source==='Tapo'));

  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/events?limit=20');
  assert.equal(response.status,200);
  const payload=await response.json();
  assert.ok(payload.events.some(event=>event.source==='GROHE'));
  assert.ok(payload.events.some(event=>event.source==='Tapo'));
  await server.shutdown();

  assert.doesNotThrow(()=>eventLog.getEvents());

  eventLog.close();
  assert.throws(()=>eventLog.getEvents(),/Event log is closed/);
});
