import {PlejdCloudError} from './errors.mjs';

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asString(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function asInteger(value) {
  if (typeof value === 'boolean' || value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

/**
 * Map the read-only inventory subset from the unwrapped getSiteById result.
 * Plejd's Parse function returns a site object (or a one-item array containing it);
 * the cloud client is responsible for unwrapping that result before calling this mapper.
 */
export function mapPlejdSite(rawSite) {
  const site = asRecord(rawSite);
  // getSiteById returns inventory collections at the root, but site identity
  // metadata (siteId/title) is nested under `site`.
  const siteMetadata = asRecord(site.site);
  const siteId = asString(site.siteId) || asString(siteMetadata.siteId);
  if (!siteId) throw new PlejdCloudError('Plejd site response is missing siteId.');
  if (!Array.isArray(site.devices)) {
    throw new PlejdCloudError('Plejd site response is missing its devices list.');
  }

  // plejdDevices contains physical hardware metadata. The cloud response normally
  // supplies hardwareId, not a human-readable model name.
  const hardwareById = new Map();
  for (const item of Array.isArray(site.plejdDevices) ? site.plejdDevices : []) {
    const device = asRecord(item);
    const id = asString(device.deviceId);
    if (id) hardwareById.set(id, device);
  }

  const outputAddress = asRecord(site.outputAddress);
  const deviceAddress = asRecord(site.deviceAddress);
  const roomsById = new Map();
  for (const item of Array.isArray(site.rooms) ? site.rooms : []) {
    const room = asRecord(item);
    const id = asString(room.roomId);
    if (id) roomsById.set(id, asString(room.title, 'Okänt rum'));
  }

  // devices[] is one entry per output. Keep a stable zero-based output index
  // for each physical device, matching outputAddress[deviceId][index].
  const outputIndexes = new Map();
  const devices = [];
  for (const item of site.devices) {
    const info = asRecord(item);
    const deviceId = asString(info.deviceId);
    if (!deviceId) continue;

    const outputIndex = outputIndexes.get(deviceId) ?? 0;
    outputIndexes.set(deviceId, outputIndex + 1);
    const hardware = hardwareById.get(deviceId);
    const hardwareId = asInteger(hardware?.hardwareId);
    const addressMap = asRecord(outputAddress[deviceId]);
    const address = asInteger(addressMap[String(outputIndex)] ?? deviceAddress[deviceId]);
    const roomId = asString(info.roomId) || null;
    const outputType = asString(info.outputType, 'UNKNOWN').toUpperCase();
    const category = outputType === 'LIGHT' ? 'light'
      : outputType === 'RELAY' ? 'switch'
      : outputType === 'COVERABLE' ? 'cover'
      : outputType === 'THERMOSTAT' ? 'climate' : 'unknown';

    devices.push({
      id: deviceId,
      outputIndex,
      name: asString(info.title, 'Plejd-enhet'),
      model: asString(hardware?.model, hardwareId === null ? 'Okänd modell' : `Hardware ${hardwareId}`),
      hardwareId,
      category,
      roomId,
      room: roomId ? roomsById.get(roomId) ?? 'Okänt rum' : 'Ej placerad',
      address,
      on: null,
      level: null,
      // An address alone is not enough: a physical hardware record must also exist.
      available: address !== null && hardwareId !== null,
    });
  }

  const gateways = (Array.isArray(site.gateways) ? site.gateways : [])
    .map(item => {
      const gateway = asRecord(item);
      return {
        id: asString(gateway.deviceId),
        name: asString(gateway.title, 'Plejd Gateway'),
        model: 'GWY-01',
      };
    })
    .filter(gateway => gateway.id);

  return {
    provider: 'Plejd',
    site: {id: siteId, name: asString(site.title) || asString(siteMetadata.title, 'Plejd-installation')},
    readOnly: true,
    rooms: [...roomsById].map(([id, name]) => ({id, name})),
    devices,
    gateways,
    gatewayAvailable: gateways.length > 0,
  };
}
