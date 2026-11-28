const WS_PACKET_LENGTH = 23;
const WS_DATA_OFFSET = 4;
const MAX_WS_DATA = WS_PACKET_LENGTH - WS_DATA_OFFSET;

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function decodeBase64Json(value) {
  if (typeof value !== 'string' || !value || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null;
  try {
    const bytes = Buffer.from(value, 'base64');
    if (!bytes.length || bytes.toString('base64') !== value) return null;
    return asRecord(JSON.parse(bytes.toString('utf8')));
  } catch {
    return null;
  }
}

/**
 * Decode a Plejd MeshStateReply into address-keyed read-only output states.
 * The reported level is a uint16; its high byte is the 0-255 dimmer value.
 */
export function parsePlejdMeshStateReply(report) {
  if (report?.controlType !== 'MeshStateReply') return [];
  const states = [];
  for (const [key, value] of Object.entries(report)) {
    if (key === 'controlType' || !/^\\d+$/.test(key) || typeof value !== 'string') continue;
    const match = /^(0|1),(\\d+)$/.exec(value);
    if (!match) continue;
    const rawLevel = Number(match[2]);
    if (!Number.isSafeInteger(rawLevel) || rawLevel > 0xffff) continue;
    const address = Number(key);
    if (!Number.isInteger(address) || address < 0 || address > 255) continue;
    states.push({address, on: match[1] === '1', level: rawLevel >> 8});
  }
  return states;
}

/**
 * Decode one incoming Plejd WebSocket frame.
 * Supported read-only messages are MeshStateReply, output state/level pushes,
 * state-only pushes, and Pong. Unknown commands are ignored.
 */
export function decodePlejdGatewayFrame(input) {
  let frame;
  try {
    frame = asRecord(typeof input === 'string' ? JSON.parse(input) : input);
  } catch {
    return null;
  }
  if (!frame || typeof frame.data !== 'string') return null;
  const inner = decodeBase64Json(frame.data);
  if (!inner) return null;

  if (inner.controlType === 'MeshStateReply') {
    return {type: 'snapshot', states: parsePlejdMeshStateReply(inner)};
  }
  if (inner.controlType === 'Pong') return {type: 'pong'};

  if (typeof inner.raw !== 'string' || !Number.isInteger(inner.index) || inner.index < 0 || inner.index > 255) {
    return null;
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(inner.raw)) return null;

  let packet;
  try {
    packet = Buffer.from(inner.raw, 'base64');
  } catch {
    return null;
  }
  if (packet.length !== WS_PACKET_LENGTH || packet.toString('base64') !== inner.raw) return null;
  const dataLength = packet[3];
  if (dataLength > MAX_WS_DATA) return null;
  const data = packet.subarray(WS_DATA_OFFSET, WS_DATA_OFFSET + dataLength);
  const command = (packet[2] << 8) | packet[1];

  // 0x0098: broadcast on/off + level. The third payload byte is the 0-255 level.
  if (command === 0x0098 && data.length >= 3) {
    return {
      type: 'outputState',
      state: {address: inner.index, on: data[0] !== 0, level: data[2]},
    };
  }

  // 0x0097: state-only on/off. Preserve the last known dimmer level in the monitor.
  if (command === 0x0097 && data.length >= 1 && (data[0] === 0 || data[0] === 1)) {
    return {
      type: 'outputState',
      state: {address: inner.index, on: data[0] === 1, level: null},
    };
  }

  // 0x00C8 read reply: [output index, state, level low, level high].
  if (command === 0x00c8 && data.length >= 4) {
    return {
      type: 'outputState',
      state: {address: data[0], on: data[2] > 0 || data[1] !== 0, level: data[2]},
    };
  }

  return null;
}
