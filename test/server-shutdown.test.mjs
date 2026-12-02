import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from '../server.mjs';

function dependencies(overrides={}){
 const calls=[];
 const resource=name=>({close(){calls.push(name);}});
 return {
  calls,
  eventLog:{close(){calls.push('EventLog');}},
  tibberMonitor:{...resource('Tibber'),getStatus:()=>({configured:false}),getHistory:()=>({samples:[]}),getPrices:()=>({})},
  nordPoolPrices:{getStatus:()=>({prices:[]}),refresh:async()=>({})},
  myUplink:{...resource('myUplink'),status:callback=>callback(200,'{"connected":false}'),fetchPointData:async()=>({devices:[]})},
  nibeHistory:{...resource('NIBE history'),getLatest:()=>[],record:()=>calls.push('record NIBE'),prune(){}},
  groheMonitor:{...resource('GROHE'),getStatus:()=>({configured:false,connected:false}),getDevices:()=>[],getHistory:()=>({samples:[]}),refresh:async()=>({})},
  tapoMonitor:{...resource('Tapo'),getStatus:()=>({configured:false,connected:false,connectedCount:0,deviceCount:0}),getDevices:()=>[],getHistory:()=>({samples:[]}),getSummary:()=>({}),refresh:async()=>({})},
  ...overrides,
 };
}

test('server shutdown is idempotent, waits for active collection and leaves injected EventLog open',async()=>{
 let release;
 const pending=new Promise(resolve=>{release=resolve;});
 let finished=false;
 const deps=dependencies({
  myUplink:{
   status:callback=>callback(200,'{"connected":false}'),
   fetchPointData:()=>pending.then(()=>({devices:[]})),
   close(){deps.calls.push('myUplink');},
  },
 });
 const server=createServer({...deps,autoCollect:true});
 try{
  const first=server.shutdown();
  const second=server.shutdown();
  assert.equal(first,second,'repeated shutdown calls share one Promise');
  first.then(()=>{finished=true;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(finished,false,'shutdown waits for the pending NIBE collection');
  release();
  await first;
  assert.equal(finished,true);
  assert.ok(deps.calls.includes('Tibber'));
  assert.ok(deps.calls.includes('GROHE'));
  assert.ok(deps.calls.includes('Tapo'));
  assert.ok(deps.calls.includes('NIBE history'));
  assert.equal(deps.calls.includes('EventLog'),false,'the server must not close an injected EventLog');
 }finally{
  release?.();
  await server.shutdown();
 }
});

test('server attempts to close remaining resources if one close operation fails',async()=>{
 const deps=dependencies({
  groheMonitor:{
   getStatus:()=>({configured:false,connected:false}),getDevices:()=>[],getHistory:()=>({samples:[]}),
   refresh:async()=>({}),close(){deps.calls.push('GROHE');throw new Error('GROHE close failed');},
  },
 });
 const server=createServer({...deps,autoCollect:false});
 await assert.rejects(server.shutdown(),/GROHE close failed/);
 for(const name of ['Tibber','myUplink','NIBE history','Tapo'])assert.ok(deps.calls.includes(name),name+' still closes');
 assert.equal(deps.calls.includes('EventLog'),false);
});
