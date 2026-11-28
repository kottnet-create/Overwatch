import test from 'node:test';
import assert from 'node:assert/strict';
import {mapPlejdSite} from '../../integrations/plejd/plejd-mapper.mjs';
import {PlejdCloudError} from '../../integrations/plejd/errors.mjs';

test('maps rooms, output devices and GWY-01 without exposing cloud secrets', () => {
  const result = mapPlejdSite({
    siteId: 'site-1', title: 'Hemma', plejdMesh: {cryptoKey: 'secret-must-not-escape'},
    devices: [
      {deviceId: 'device-1', title: 'Taklampa', outputType: 'LIGHT', roomId: 'room-1'},
      {deviceId: 'device-2', title: 'Hallrelä', outputType: 'RELAY'},
    ],
    plejdDevices: [
      {deviceId: 'device-1', hardwareId: 1, model: 'DIM-01'},
      {deviceId: 'device-2', hardwareId: 3, model: 'CTR-01'},
    ],
    outputAddress: {'device-1': {'0': 12}}, deviceAddress: {'device-2': 13},
    rooms: [{roomId: 'room-1', title: 'Hall'}], gateways: [{deviceId: 'gateway-1', title: 'Gateway'}],
  });
  assert.equal(result.provider, 'Plejd');
  assert.equal(result.readOnly, true);
  assert.equal(result.site.name, 'Hemma');
  assert.deepEqual(result.rooms, [{id: 'room-1', name: 'Hall'}]);
  assert.equal(result.devices[0].address, 12);
  assert.equal(result.devices[0].room, 'Hall');
  assert.equal(result.devices[0].on, null);
  assert.equal(result.devices[1].category, 'switch');
  assert.equal(result.gateways[0].model, 'GWY-01');
  assert.equal(JSON.stringify(result).includes('secret-must-not-escape'), false);
});

test('rejects malformed site data instead of reporting an empty installation', () => {
  assert.throws(() => mapPlejdSite({siteId: 'site-1'}), PlejdCloudError);
});

test('keeps unknown addresses unavailable instead of inventing an address', () => {
  const result = mapPlejdSite({
    siteId: 'site-2', devices: [{deviceId: 'device-1', title: 'Okänd', outputType: 'LIGHT'}],
    plejdDevices: [{deviceId: 'device-1', hardwareId: 1}],
  });
  assert.equal(result.devices[0].address, null);
  assert.equal(result.devices[0].available, false);
});
