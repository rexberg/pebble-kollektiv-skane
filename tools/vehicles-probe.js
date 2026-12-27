#!/usr/bin/env node
// Phase 6 feasibility probe: fetch Skånetrafiken GTFS-RT VehiclePositions, decode it, and check
// whether its trip IDs match the trip IDs the Trafiklab Realtime API returns for departures.
// Keys come from the environment or the gitignored .env: GTFS_RT_KEY (GTFS Regional Realtime)
// and TRAFIKLAB_KEY (Realtime API). Usage: node tools/vehicles-probe.js [areaId ...] [--save]
const fs = require('fs');
const path = require('path');
const { decodeFeed, vehicles } = require('../src/pkjs/gtfsrt');
const { normalize } = require('../src/pkjs/departures');

function env(name) {
  if (process.env[name]) return process.env[name];
  try {
    const m = new RegExp('^\\s*' + name + '\\s*=\\s*[\'"]?([^\'"\\s]+)', 'm').exec(fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8'));
    return m ? m[1] : '';
  } catch { return ''; }
}
const rtKey = env('GTFS_RT_KEY'), apiKey = env('TRAFIKLAB_KEY');
if (!rtKey || !apiKey) { console.error('Need GTFS_RT_KEY and TRAFIKLAB_KEY in env or .env'); process.exit(2); }

const args = process.argv.slice(2);
const save = args.includes('--save');
const areas = args.filter((a) => !a.startsWith('--'));
if (!areas.length) areas.push('740000003', '740001587', '740000120'); // Malmö C, Triangeln, Lund C

(async () => {
  const t0 = Date.now();
  const res = await fetch(`https://opendata.samtrafiken.se/gtfs-rt/skane/VehiclePositions.pb?key=${encodeURIComponent(rtKey)}`, { headers: { 'Accept-Encoding': 'gzip' } });
  if (!res.ok) { console.error('VehiclePositions HTTP', res.status); process.exit(1); }
  const buf = new Uint8Array(await res.arrayBuffer());
  const t1 = Date.now();
  console.log(`VehiclePositions: HTTP ${res.status}, ${buf.length} bytes decoded body (content-encoding: ${res.headers.get('content-encoding') || 'none'}, content-length: ${res.headers.get('content-length') || '?'}), ${t1 - t0} ms`);
  if (save) {
    const f = path.join(__dirname, '..', 'tests', 'fixtures', `vehiclepositions-${Date.now()}.raw.pb`);
    fs.writeFileSync(f, buf);
    console.log('saved', path.relative(process.cwd(), f));
  }
  const feed = decodeFeed(buf);
  const vs = vehicles(feed);
  const now = Date.now() / 1000;
  const ages = vs.map((v) => now - v.ts).sort((a, b) => a - b);
  console.log(`decode ${Date.now() - t1} ms; header ts age ${Math.round(now - feed.header.timestamp)} s; entities ${feed.entity.length}, with position ${vs.length}`);
  console.log(`position age s: median ${Math.round(ages[ages.length >> 1])}, p90 ${Math.round(ages[Math.floor(ages.length * 0.9)])}`);
  const withTrip = vs.filter((v) => v.tripId);
  console.log(`with tripId ${withTrip.length}, with routeId ${vs.filter((v) => v.routeId).length}, with bearing ${vs.filter((v) => v.bearing != null).length}, with speed ${vs.filter((v) => v.speed != null).length}`);
  console.log('sample:', JSON.stringify(vs.slice(0, 3)));

  const byTrip = new Map(withTrip.map((v) => [v.tripId, v]));
  for (const area of areas) {
    const r = await fetch(`https://realtime-api.trafiklab.se/v1/departures/${area}?key=${encodeURIComponent(apiKey)}`);
    const deps = normalize(await r.json());
    const soon = deps.filter((d) => d.pred - now < 20 * 60);
    const matched = soon.filter((d) => byTrip.has(d.tripId));
    console.log(`\n${area}: ${soon.length} departures in next 20 min, ${matched.length} matched a vehicle by trip_id`);
    for (const d of soon.slice(0, 12)) {
      const v = byTrip.get(d.tripId);
      const where = v ? `vehicle ${v.vehicleId || v.label} @ ${v.lat.toFixed(4)},${v.lon.toFixed(4)} brg ${v.bearing ?? '-'} age ${Math.round(now - v.ts)}s` : '-';
      console.log(`  ${d.mode} ${d.line.padEnd(5)} ${d.dest.slice(0, 22).padEnd(22)} ${d.rt ? 'rt' : '--'} trip ${d.tripId}  ${where}`);
    }
  }
  // ID format comparison, in case nothing matches.
  console.log('\nGTFS-RT tripId samples:', withTrip.slice(0, 5).map((v) => v.tripId).join(', '));
})().catch((e) => { console.error('Error:', e.message); process.exit(1); });
