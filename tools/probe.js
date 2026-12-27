#!/usr/bin/env node
// Phase 1 prototype: print upcoming departures for a stop using the Trafiklab Realtime API.
// Usage: node tools/probe.js "Malmö C" [--id 740000003] [--lines 3,8] [--save]
// --save writes the raw response to tests/fixtures/<areaId>-<time>.json (key never written).
const fs = require('fs');
const path = require('path');
const { createClient } = require('../src/pkjs/trafiklab');
const { normalize, select } = require('../src/pkjs/departures');

// Key from the environment, or from a gitignored .env file in the project root (TRAFIKLAB_KEY=...).
function keyFromDotenv() {
  try {
    const m = /^\s*TRAFIKLAB_KEY\s*=\s*['"]?([^'"\s]+)/m.exec(fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8'));
    return m ? m[1] : '';
  } catch { return ''; }
}
const key = process.env.TRAFIKLAB_KEY || keyFromDotenv();
if (!key) { console.error('Set TRAFIKLAB_KEY in the environment or in .env (Trafiklab Realtime API key).'); process.exit(2); }

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : null; };
const save = args.includes('--save') && args.splice(args.indexOf('--save'), 1);
const id = flag('--id');
const lines = flag('--lines');
const query = args.join(' ') || 'Malmö C';

const http = (url) => fetch(url).then(async (r) => ({ status: r.status, body: await r.text() }));
const client = createClient({ http, getKey: () => key });

const hhmm = (e) => new Date(e * 1000).toLocaleTimeString('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit' });

(async () => {
  let areaId = id, name = id;
  if (!areaId) {
    const res = await client.searchStops(query);
    const groups = res.stop_groups || [];
    if (!groups.length) { console.error('No stops match', query); process.exit(1); }
    groups.slice(0, 5).forEach((g, i) => console.log(`${i ? ' ' : '*'} ${g.id}  ${g.name}  [${(g.transport_modes || []).join(',')}] ${g.area_type} (${(g.stops || []).length} child stops)`));
    areaId = groups[0].id; name = groups[0].name;
  }
  const json = await client.departures(areaId);
  if (save) {
    const f = path.join(__dirname, '..', 'tests', 'fixtures', `${areaId}-${Date.now()}.raw.json`);
    fs.writeFileSync(f, JSON.stringify(json, null, 2));
    console.log('saved', path.relative(process.cwd(), f));
  }
  const now = Math.floor(Date.now() / 1000);
  const deps = select(normalize(json), { lines: lines ? lines.split(',') : 'all' }, { now, limit: 20 });
  console.log(`\n${name} (${areaId}) - API timestamp ${json.timestamp}\n`);
  for (const d of deps) {
    const mins = Math.round((d.pred - now) / 60);
    const delay = d.delay ? ` (${d.delay > 0 ? '+' : ''}${Math.round(d.delay / 60)} min)` : '';
    const status = d.cancelled ? ' CANCELLED' : d.rt ? '' : ' no-RT';
    console.log(`${d.mode} ${d.line.padEnd(8)} ${d.dest.slice(0, 24).padEnd(24)} ${hhmm(d.sched)}->${hhmm(d.pred)}${delay} ${String(mins).padStart(3)} min  pl ${d.platform || '-'}  trip ${d.tripId || '-'}  stop ${d.stopId || '-'}${status}`);
  }
  if (!deps.length) console.log('No departures in the next 60 minutes.');
})().catch((e) => { console.error('Error:', e.code != null ? `status ${e.code}` : '', e.message); process.exit(1); });
