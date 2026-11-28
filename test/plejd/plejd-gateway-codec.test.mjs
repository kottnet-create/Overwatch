import test from 'node:test';
import assert from 'node:assert/strict';
import {decodePlejdGatewayFrame, parsePlejdMeshStateReply} from '../../integrations/plejd/plejd-gateway-codec.mjs';

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64');
const frame = inner => JSON.stringify({topic:'control.out',op:'update',data:encode(inner)});
const pushFrame = ({address=17,command=0x0098,data=[1,0,200]}) => {
  const packet = Buffer.alloc(23);
  packet[0] = 0;
  packet[1] = command & 0xff;
  packet[2] = command >> 8;
  packet[3] = data.length;
  packet.set(data,4);
  return frame({raw:packet.toString('base64'),index:address});
};

test('parses MeshStateReply addresses and uint16 dimmer level',()=>{
  assert.deepEqual(parsePlejdMeshStateReply({
    controlType:'MeshStateReply',
    '11':'0,41984',
    '12':'1,65535',
    invalid:'1,100',
    '13':'2,100',
    '14':'1,65536',
  }),[
    {address:11,on:false,level:164},
    {address:12,on:true,level:255},
  ]);
});

test('decodes a full output state push',()=>{
  assert.deepEqual(decodePlejdGatewayFrame(pushFrame({address:23,data:[1,0,173]})),{
    type:'outputState',
    state:{address:23,on:true,level:173},
  });
});

test('decodes a state-only push and leaves level unknown',()=>{
  assert.deepEqual(decodePlejdGatewayFrame(pushFrame({address:24,command:0x0097,data:[0]})),{
    type:'outputState',
    state:{address:24,on:false,level:null},
  });
});

test('decodes a 0x00C8 output read reply',()=>{
  assert.deepEqual(decodePlejdGatewayFrame(pushFrame({address:99,command:0x00c8,data:[2,0,120,0]})),{
    type:'outputState',
    state:{address:2,on:true,level:120},
  });
});

test('recognizes Pong and snapshot frames',()=>{
  assert.deepEqual(decodePlejdGatewayFrame(frame({controlType:'Pong'})),{type:'pong'});
  assert.deepEqual(decodePlejdGatewayFrame(frame({controlType:'MeshStateReply','4':'1,32768'})),{
    type:'snapshot',
    states:[{address:4,on:true,level:128}],
  });
});

test('ignores malformed and unsupported frames',()=>{
  assert.equal(decodePlejdGatewayFrame('not-json'),null);
  assert.equal(decodePlejdGatewayFrame(JSON.stringify({data:'!!!'})),null);
  assert.equal(decodePlejdGatewayFrame(frame({raw:'AAAA',index:1})),null);
  assert.equal(decodePlejdGatewayFrame(frame({raw:Buffer.alloc(23).toString('base64'),index:1})),null);
});
