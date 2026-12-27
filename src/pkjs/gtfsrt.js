// Minimal GTFS-Realtime protobuf decoder (VehiclePositions subset), no dependencies.
// Works on an ArrayBuffer or Uint8Array in both PKJS and Node. Unknown fields are skipped,
// so new optional fields in the feed never break decoding.
// Field numbers from https://gtfs.org/realtime/reference/ (gtfs-realtime.proto).

// Schema: field number -> [name, type, repeated?, subSchema?]
var TRIP = {
  1: ['tripId', 'string'], 2: ['startTime', 'string'], 3: ['startDate', 'string'],
  4: ['scheduleRelationship', 'varint'], 5: ['routeId', 'string'], 6: ['directionId', 'varint']
};
var POSITION = {
  1: ['lat', 'float'], 2: ['lon', 'float'], 3: ['bearing', 'float'], 4: ['odometer', 'double'], 5: ['speed', 'float']
};
var VEHICLE_DESC = { 1: ['id', 'string'], 2: ['label', 'string'], 3: ['licensePlate', 'string'] };
var VEHICLE_POS = {
  1: ['trip', 'message', false, TRIP],
  2: ['position', 'message', false, POSITION],
  3: ['currentStopSequence', 'varint'],
  4: ['currentStatus', 'varint'],
  5: ['timestamp', 'varint'],
  7: ['stopId', 'string'],
  8: ['vehicle', 'message', false, VEHICLE_DESC],
  9: ['occupancyStatus', 'varint'],
  10: ['occupancyPercentage', 'varint']
};
var HEADER = { 1: ['version', 'string'], 2: ['incrementality', 'varint'], 3: ['timestamp', 'varint'] };
var ENTITY = { 1: ['id', 'string'], 2: ['isDeleted', 'varint'], 4: ['vehicle', 'message', false, VEHICLE_POS] };
var FEED = { 1: ['header', 'message', false, HEADER], 2: ['entity', 'message', true, ENTITY] };

function utf8(bytes, start, end) {
  var out = '', i = start;
  while (i < end) {
    var c = bytes[i++];
    if (c < 0x80) out += String.fromCharCode(c);
    else if (c < 0xe0) out += String.fromCharCode(((c & 0x1f) << 6) | (bytes[i++] & 0x3f));
    else if (c < 0xf0) out += String.fromCharCode(((c & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
    else {
      var cp = ((c & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

function decode(bytes, view, pos, end, schema) {
  var msg = {};
  while (pos < end) {
    // Tag varint (field numbers here are small, but read generically).
    var tag = 0, shift = 0, b;
    do { b = bytes[pos++]; tag += (b & 0x7f) * Math.pow(2, shift); shift += 7; } while (b & 0x80);
    var field = Math.floor(tag / 8), wire = tag & 7;
    var def = schema[field];
    var value, len;
    if (wire === 0) {
      value = 0; shift = 0;
      do { b = bytes[pos++]; value += (b & 0x7f) * Math.pow(2, shift); shift += 7; } while (b & 0x80);
    } else if (wire === 1) {
      value = def && def[1] === 'double' ? view.getFloat64(pos, true) : null;
      pos += 8;
    } else if (wire === 5) {
      value = def && def[1] === 'float' ? view.getFloat32(pos, true) : null;
      pos += 4;
    } else if (wire === 2) {
      len = 0; shift = 0;
      do { b = bytes[pos++]; len += (b & 0x7f) * Math.pow(2, shift); shift += 7; } while (b & 0x80);
      if (def && def[1] === 'message') value = decode(bytes, view, pos, pos + len, def[3]);
      else if (def && def[1] === 'string') value = utf8(bytes, pos, pos + len);
      pos += len;
    } else {
      throw new Error('unsupported wire type ' + wire);
    }
    if (pos > end) throw new Error('truncated message');
    if (!def || value === undefined || value === null) continue;
    if (def[2]) (msg[def[0]] || (msg[def[0]] = [])).push(value);
    else msg[def[0]] = value;
  }
  return msg;
}

// Returns {header:{timestamp,...}, entity:[{id, vehicle:{trip, position, timestamp, vehicle, ...}}]}
function decodeFeed(buffer) {
  var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return decode(bytes, view, 0, bytes.length, FEED);
}

// Flattens to [{tripId, routeId, directionId, startDate, vehicleId, label, lat, lon, bearing, speed, ts, stopId, status}]
function vehicles(feed) {
  var out = [];
  (feed.entity || []).forEach(function (e) {
    var v = e.vehicle;
    if (!v || !v.position || e.isDeleted) return;
    var t = v.trip || {}, d = v.vehicle || {}, p = v.position;
    out.push({
      tripId: t.tripId || '', routeId: t.routeId || '', directionId: t.directionId,
      startDate: t.startDate || '', vehicleId: d.id || '', label: d.label || '',
      lat: p.lat, lon: p.lon, bearing: p.bearing, speed: p.speed,
      ts: v.timestamp || (feed.header && feed.header.timestamp) || 0,
      stopId: v.stopId || '', status: v.currentStatus
    });
  });
  return out;
}

module.exports = { decodeFeed: decodeFeed, vehicles: vehicles };
