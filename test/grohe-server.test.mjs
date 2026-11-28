import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from '../server.mjs';

function makeServer(){
  const groheMonitor={
    refresh:async()=>({updated:true}),
    getStatus:()=>({provider:'GROHE',configured:true,connected:true,readOnly:true,deviceCount:2}),
    getDevices:()=>[{key:'safe-key',name:'Mina Guard',room:'Källare',kind:'guard'}],
    getHistory:hours=>({source:'GROHE',hours,retentionDays:30,count:1,samples:[]}),
    getSummary:()=>({source:'GROHE',readOnly:true,waterTodayLiters:12.5}),
    close(){},
  };
  const tibberMonitor={getStatus:()=>({configured:false}),getHistory:()=>({}),getPrices:()=>({}),close(){}};
  const nordPoolPrices={getStatus:()=>({prices:[]}),refresh:async()=>({})};
  const myUplink={status:callback=>callback(200,'{"connected":false}'),close(){}};
  const nibeHistory={getLatest:()=>[],close(){}};
  return createServer({groheMonitor,tibberMonitor,nordPoolPrices,myUplink,nibeHistory,autoCollect:false});
}

test('GROHE read-only endpoints expose status, discovered devices and bounded history',async()=>{
  const server=makeServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const base='http://127.0.0.1:'+server.address().port;
    const status=await fetch(base+'/api/grohe/status');
    assert.equal(status.status,200);
    assert.equal((await status.json()).readOnly,true);

    const devices=await fetch(base+'/api/grohe/devices');
    const deviceBody=await devices.json();
    assert.equal(devices.status,200);
    assert.equal(deviceBody.updated,true);
    assert.equal(deviceBody.devices[0].name,'Mina Guard');

    const history=await fetch(base+'/api/grohe/history?hours=48');
    const historyBody=await history.json();
    assert.equal(history.status,200);
    assert.equal(historyBody.hours,48);

    const summary=await fetch(base+'/api/grohe/summary');
    const summaryBody=await summary.json();
    assert.equal(summary.status,200);
    assert.equal(summaryBody.readOnly,true);
    assert.equal(summaryBody.waterTodayLiters,12.5);
  }finally{
    await new Promise(resolve=>server.close(resolve));
  }
});

test('GROHE endpoints reject write methods',async()=>{
  const server=makeServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/grohe/devices',{method:'POST'});
    assert.equal(response.status,405);
  }finally{
    await new Promise(resolve=>server.close(resolve));
  }
});
