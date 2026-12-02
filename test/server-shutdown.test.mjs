import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from '../server.mjs';

function makeDependencies(overrides={}) {
  const calls=[];
  const resource=(name,extra={})=>({
    close(){calls.push(name);},
    ...extra,
  });
  const dependencies={
    calls,
    eventLog:{close(){calls.push('EventLog');}},
    tibberMonitor:resource('Tibber',{
      subscribe:()=>()=>calls.push('unsubscribe'),
      getStatus:()=>({configured:false}),
      getHistory:()=>({samples:[]}),
      getPrices:()=>({}),
    }),
    nordPoolPrices:{getStatus:()=>({prices:[]}),refresh:async()=>({})},
    myUplink:resource('myUplink',{
      status:callback=>callback(200,'{"connected":false}'),
      fetchPointData:async()=>({devices:[]}),
    }),
    nibeHistory:resource('NIBE history',{
      getLatest:()=>[],
      record:()=>calls.push('record NIBE'),
    }),
    groheMonitor:resource('GROHE',{
      getStatus:()=>({configured:false,connected:false}),
      getDevices:()=>[],
      getHistory:()=>({samples:[]}),
      refresh:async()=>({}),
    }),
    tapoMonitor:resource('Tapo',{
      getStatus:()=>({configured:false,connected:false,connectedCount:0,deviceCount:0}),
      getDevices:()=>[],
      getHistory:()=>({samples:[]}),
      getSummary:()=>({}),
      refresh:async()=>({}),
    }),
    plejdMonitor:resource('Plejd',{
      start:()=>calls.push('Plejd start'),
      getStatus:()=>({}),
      refresh:async()=>({}),
      getInventory:()=>[],
      getGatewayDiagnostics:()=>[],
    }),
  };
  return {...dependencies,...overrides};
}

test('server shutdown is idempotent and waits for an active NIBE collection',async()=>{
  let resolveCollection;
  let collectionFinished=false;
  const deps=makeDependencies({
    myUplink:{
      status:callback=>callback(200,'{"connected":false}'),
      fetchPointData:()=>new Promise(resolve=>{resolveCollection=()=>resolve({devices:[]});}),
      close(){deps.calls.push('myUplink');},
    },
  });
  const server=createServer({...deps,autoCollect:true});
  try {
    assert.equal(typeof resolveCollection,'function');
    const first=server.shutdown();
    const second=server.shutdown();
    assert.equal(first,second,'repeated shutdown calls must share one Promise');
    first.then(()=>{collectionFinished=true;});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(collectionFinished,false,'shutdown must wait for the in-flight collection');
    resolveCollection();
    await first;
    assert.equal(collectionFinished,true);
    assert.equal(deps.calls.filter(name=>name==='Plejd').length,1);
    assert.equal(deps.calls.filter(name=>name==='Tibber').length,1);
    assert.equal(deps.calls.filter(name=>name==='myUplink').length,1);
    assert.equal(deps.calls.includes('EventLog'),false,'an injected EventLog remains owned by its caller');
  } finally {
    resolveCollection?.();
    await server.shutdown();
  }
});

test('a resource close failure does not prevent later resources from closing',async()=>{
  const deps=makeDependencies({
    plejdMonitor:{
      start(){},
      close(){deps.calls.push('Plejd');throw new Error('Plejd close failed');},
    },
  });
  const server=createServer({...deps,autoCollect:false});
  await assert.rejects(server.shutdown(),/Plejd close failed/);
  for(const name of ['Tibber','myUplink','NIBE history','GROHE','Tapo']) {
    assert.equal(deps.calls.includes(name),true,name+' should still close');
  }
  assert.equal(deps.calls.includes('EventLog'),false,'an injected EventLog must not be closed by the server');
});

test('Plejd does not start if the server is already shutting down when it begins listening',async()=>{
  const deps=makeDependencies();
  const server=createServer({...deps,autoCollect:false});
  await server.shutdown();
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  assert.equal(deps.calls.includes('Plejd start'),false);
  await new Promise(resolve=>server.close(resolve));
});


test('HTTP API rejects requests after shutdown begins without starting provider work',async()=>{
  let refreshCalls=0;
  const deps=makeDependencies({
    groheMonitor:{
      getStatus:()=>({configured:true,connected:true}),
      getDevices:()=>[],
      getHistory:()=>({samples:[]}),
      refresh:async()=>{refreshCalls++;return {updated:true};},
    },
  });
  const server=createServer({...deps,autoCollect:false});
  await server.shutdown();
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  try {
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/grohe/devices');
    assert.equal(response.status,503);
    assert.match(await response.text(),/shutting down/i);
    assert.equal(refreshCalls,0,'provider refresh must not start after shutdown begins');
  } finally {
    await new Promise(resolve=>server.close(resolve));
  }
});
