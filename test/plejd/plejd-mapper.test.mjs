import test from 'node:test';
import assert from 'node:assert/strict';
import {mapPlejdSite} from '../../integrations/plejd/plejd-mapper.mjs';
import {PlejdCloudError} from '../../integrations/plejd/errors.mjs';

const realisticSite = () => ({
  site: {siteId: 'site-1', title: 'Hemma'},
  plejdMesh: {
    cryptoKey: 'secret-crypto-key',
    meshKey: 'secret-mesh-key',
  },
  devices: [
    {deviceId: 'device-1', title: 'Taklampa', outputType: 'LIGHT', roomId: 'room-1', traits: 1},
    {deviceId: 'device-2', title: 'Pump', outputType: 'RELAY'},
    // A second output belonging to the same physical device.
    {deviceId: 'device-2', title: 'Pump output 2', outputType: 'RELAY'},
  ],
  plejdDevices: [
    {deviceId: 'device-1', hardwareId: '1'},
    {deviceId: 'device-2', hardwareId: '18'},
  ],
  outputAddress: {
    'device-1': {'0': 12},
    'device-2': {'0': 20, '1': 21},
  },
  deviceAddress: {'device-1': 11, 'device-2': 19},
  rooms: [{roomId: 'room-1', title: 'Hall'}],
  gateways: [{deviceId: 'gateway-1', hardwareId: '100', firmware: 12345, resourceSetId: 'private-resource-id'}],
});

test('maps the real getSiteById shape, multiple outputs and GWY-01 without exposing secrets', () => {
  const result = mapPlejdSite(realisticSite());

  assert.equal(result.provider, 'Plejd');
  assert.equal(result.readOnly, true);
  assert.deepEqual(result.site, {id: 'site-1', name: 'Hemma'});
  assert.deepEqual(result.rooms, [{id: 'room-1', name: 'Hall'}]);
  assert.equal(result.devices[0].address, 12);
  assert.equal(result.devices[0].room, 'Hall');
  assert.equal(result.devices[0].hardwareId, 1);
  assert.equal(result.devices[0].available, true);
  assert.equal(result.devices[0].on, null);
  assert.equal(result.devices[1].address, 20);
  assert.equal(result.devices[1].outputIndex, 0);
  assert.equal(result.devices[2].address, 21);
  assert.equal(result.devices[2].outputIndex, 1);
  assert.equal(result.gateways[0].model, 'GWY-01');
  assert.equal(result.gatewayAvailable, true);

  const serialized = JSON.stringify(result);
  for (const secret of ['secret-crypto-key', 'secret-mesh-key', 'private-resource-id']) {
    assert.equal(serialized.includes(secret), false);
  }
});

test('rejects malformed site data instead of reporting an empty installation', () => {
  assert.throws(() => mapPlejdSite({site: {siteId: 'site-1'}}), PlejdCloudError);
  assert.throws(() => mapPlejdSite({devices: []}), PlejdCloudError);
});

test('does not mark a device available without both hardware metadata and a mesh address', () => {
  const site = realisticSite();
  site.plejdDevices = [{deviceId: 'device-1', hardwareId: '1'}];
  site.outputAddress = {'device-1': {'0': 12}};
  site.deviceAddress = {'device-1': 11};
  site.devices = [
    {deviceId: 'device-1', title: 'Known', outputType: 'LIGHT'},
    {deviceId: 'device-2', title: 'Missing hardware', outputType: 'RELAY'},
  ];
  const result = mapPlejdSite(site);
  assert.equal(result.devices[0].available, true);
  assert.equal(result.devices[1].address, null);
  assert.equal(result.devices[1].hardwareId, null);
  assert.equal(result.devices[1].available, false);
});

test('uses deviceAddress as the documented fallback when an output address is absent', () => {
  const site = realisticSite();
  site.outputAddress = {};
  const result = mapPlejdSite(site);
  assert.equal(result.devices[0].address, 11);
  assert.equal(result.devices[0].available, true);
});
