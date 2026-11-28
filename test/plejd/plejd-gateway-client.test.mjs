import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createPlejdGatewayClient} from '../../integrations/plejd/plejd-gateway-client.mjs';

class FakeWebSocket extends EventEmitter {
  static CONNECTING=0; static OPEN=1; static CLOSING=2; static CLOSED=3;
  constructor(url,options){super();this.url=url;this.options=options;this.readyState=0;this.sent=[];FakeWebSocket.latest=this;}
  send(value){this.sent.push(JSON.parse(value));}
  close(){this.readyState=3;this.emit('close',1000,'closed');}
  open(){this.readyState=1;this.emit('open');}
  message(inner,topic='control.out'){
    const data=Buffer.from(JSON.stringify(inner)).toString('base64');
    this.emit('message',Buffer.from(JSON.stringify({op:'update',topic,data})));
  }
}

test('connects read-only, subscribes and requests an initial mesh snapshot',async()=>{
  const updates=[];
  const client=createPlejdGatewayClient({
    getConnectionInfo:async()=>({sessionToken:'secret',siteId:'site-id',resourceSetId:'resource-id',clientId:'stable-client-id'}),
    WebSocketImpl:FakeWebSocket,pingIntervalMs:60000,onStates:(states,status)=>updates.push({states,status}),
  });
  client.start();
  await new Promise(resolve=>setImmediate(resolve));
  const ws=FakeWebSocket.latest;
  assert.equal(ws.url,'wss://ws-ie.api.plejd.cloud');
  assert.equal(ws.options.headers.Authorization,'Bearer secret');
  assert.equal(ws.options.headers['Site-ID'],'site-id');
  ws.open();
  const topics=ws.sent.filter(message=>message.op==='subscribe').map(message=>message.topic[0]);
  assert.deepEqual(topics,['control.out','mesh.out']);
  const request=ws.sent.find(message=>message.op==='publish'&&message.topic[0]==='control.in');
  assert.deepEqual(JSON.parse(Buffer.from(request.data,'base64').toString()),{controlType:'MeshStateRequest'});
  ws.message({controlType:'MeshStateReply','11':'1,41984'});
  assert.deepEqual(client.getStates(),[{address:11,on:true,level:164}]);
  assert.equal(client.getStatus().connected,true);
  assert.ok(updates.length>0);
  client.stop();
});

test('applies live output updates and preserves a known level for state-only messages',async()=>{
  const client=createPlejdGatewayClient({
    getConnectionInfo:async()=>({sessionToken:'x',siteId:'s',resourceSetId:'r',clientId:'c'}),
    WebSocketImpl:FakeWebSocket,pingIntervalMs:60000,
  });
  client.start();await new Promise(resolve=>setImmediate(resolve));
  const ws=FakeWebSocket.latest;ws.open();
  ws.message({raw:Buffer.from([0,0x98,0,3,1,0,180,...Array(16).fill(0)]).toString('base64'),index:11},'mesh.out');
  assert.deepEqual(client.getStates(),[{address:11,on:true,level:180}]);
  ws.message({raw:Buffer.from([0,0x97,0,1,0,...Array(18).fill(0)]).toString('base64'),index:11},'mesh.out');
  assert.deepEqual(client.getStates(),[{address:11,on:false,level:180}]);
  client.stop();
});
