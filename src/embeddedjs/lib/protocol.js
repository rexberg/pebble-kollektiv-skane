// Watch side of protocol v1 (see src/pkjs/protocol.js). Pure: no Pebble imports.
export const VER = 1;
export const TYPE = { STOPS: 1, BOARD: 2, ERROR: 3, VEHICLE: 4, SUMMARY: 5, TRIP: 6, REQ_STOPS: 10, REQ_BOARD: 11, REQ_VEHICLE: 12, REQ_SUMMARY: 13, REQ_TRIP: 14 };
export const STATUS = { OK: 0, NO_NET: 1, BAD_KEY: 2, QUOTA: 3, SERVER: 4, BAD_DATA: 5, NO_KEY: 6, NO_STOPS: 7, NO_VEHICLE: 8, NO_RT_KEY: 9, NO_BINARY: 10, NO_TRIP: 11 };
export const FS_CHAR = "\x1f";
const FS = "\x1f", RS = "\x1e";

export function decodeStops(data) {
	const recs = String(data).split(RS);
	const h = recs[0].split(FS);
	const flags = Number(h[1]) || 0;
	return {
		refreshSec: Number(h[0]) || 30,
		autoOpen: !!(flags & 1),
		showPlatform: !!(flags & 2),
		showDelay: !!(flags & 4),
		demo: !!(flags & 8),
		tracking: !!(flags & 16),
		trips: !!(flags & 32),
		stops: recs.slice(1).filter(Boolean).map(r => r.split(FS)[1])
	};
}

export function decodeBoard(data) {
	const recs = String(data).split(RS);
	const h = recs[0].split(FS);
	return {
		stopIdx: Number(h[0]), stopName: h[1], fetchedAt: Number(h[2]), status: Number(h[3]),
		rows: recs.slice(1).filter(Boolean).map(r => {
			const f = r.split(FS), fl = Number(f[6]);
			return {
				line: f[0], dest: f[1], sched: Number(f[2]), pred: Number(f[3]), delay: Number(f[4]),
				platform: f[5], rt: !!(fl & 1), cancelled: !!(fl & 2), hasTrip: !!(fl & 4), departed: !!(fl & 8), mode: f[7],
				tripId: f[8] || "", num: f[9] || "", arr: Number(f[10]) || 0
			};
		})
	};
}

export const POINT = { PASSED: 1, MINE: 2, END: 4 };

export function decodeVehicle(data) {
	const s = String(data), r = Records(s);
	const h = s.substring(0, r.end).split(FS);	// the header is short; the points are walked in place
	const st = Number(h[10]);
	const posTs = Number(h[2]);
	return {
		tripId: h[0], status: Number(h[1]), posTs, fetchedAt: Number(h[3]), zoom: Number(h[4]),
		vx: Number(h[5]), vy: Number(h[6]), bearing: Number(h[7]), stopsAway: Number(h[8]), meters: Number(h[9]),
		passed: st === 1, atStop: st === 2, waiting: st === 3, nextName: h[11] || "", myName: h[12] || "",
		...decodePoints(r, posTs)
	};
}

// Walks DATA in place: the XS chunk heap (strings) can't hold the message, a split copy of it and
// the decoded result at once (stress walkthrough, 2026-12-27). Only kept strings are allocated.
// r.next() moves to the next non-empty record; r.str()/r.num() read its fields in order.
function Records(s) {
	let a = 0, end = s.indexOf(RS), f = 0, x = 0, y = 0;
	if (end < 0) end = s.length;
	const field = () => {	// x, y = [start, stop) of the next field in the current record (no allocation)
		x = Math.min(f, end);
		y = s.indexOf(FS, x);
		if (y < 0 || y > end) y = end;
		f = y + 1;
	};
	return {
		get end() { return end; },
		count() {	// non-empty records after the current one
			let n = 0;
			for (let i = end; i < s.length; ) {
				const j = s.indexOf(RS, i + 1), stop = j < 0 ? s.length : j;
				if (stop > i + 1) n++;
				i = stop;
			}
			return n;
		},
		next() {
			while (end < s.length) {
				a = end + 1;
				end = s.indexOf(RS, a);
				if (end < 0) end = s.length;
				if (end > a) { f = a; return true; }
			}
			return false;
		},
		str() { field(); return y > x ? s.substring(x, y) : ""; },
		num() { field(); return y > x ? Number(s.substring(x, y)) : NaN; }
	};
}

// Map points as parallel typed arrays, not one object per point: the XS slot heap is the watch's
// tightest memory, and a 60-stop route as objects costs ~8 KB of it. i-th point: xs[i], ys[i],
// fl[i] (POINT flags), ks[i] (trip stop index), ts[i] (epoch, 0 = unknown), names[i].
function decodePoints(r, posTs) {
	const n = r.count();
	const out = { n, xs: new Int16Array(n), ys: new Int16Array(n), fl: new Uint8Array(n), ks: new Uint16Array(n),
		ts: new Int32Array(n), names: new Array(n) };
	for (let i = 0; i < n && r.next(); i++) {
		out.xs[i] = r.num(); out.ys[i] = r.num(); out.fl[i] = r.num();
		const k = r.num();
		out.ks[i] = Number.isNaN(k) ? i : k;
		out.names[i] = r.str();
		const dt = r.num();
		out.ts[i] = Number.isNaN(dt) ? 0 : posTs + dt;
	}
	return out;
}

export const TRIP_STOP = { RT: 1, CANCELLED: 2, MINE: 4, FAV: 8 };

// -> { tripId, status, fetchedAt, n, names[], ts: Int32Array (epoch, 0 = unknown), fl: Uint8Array (TRIP_STOP) }
export function decodeTrip(data) {
	const s = String(data), r = Records(s);
	const h = s.substring(0, r.end).split(FS);
	const base = Number(h[3]), n = r.count();
	const t = { tripId: h[0], status: Number(h[1]), fetchedAt: Number(h[2]), n, names: new Array(n), ts: new Int32Array(n), fl: new Uint8Array(n) };
	for (let i = 0; i < n && r.next(); i++) {
		t.names[i] = r.str();
		const dt = r.num();
		t.ts[i] = !Number.isNaN(dt) && base ? base + dt : 0;
		t.fl[i] = r.num() || 0;
	}
	return t;
}

// -> { [stopIdx]: { last: dep|null, next: [dep...] } }, dep = { line, mode, pred, rt, cancelled }
export function decodeSummary(data) {
	const out = {};
	const dep = (f, i) => f[i] ? {
		line: f[i], mode: f[i + 1], pred: Number(f[i + 2]),
		rt: !!(Number(f[i + 3]) & 1), cancelled: !!(Number(f[i + 3]) & 2)
	} : null;
	for (const r of String(data).split(RS)) {
		if (!r) continue;
		const f = r.split(FS);
		out[Number(f[0])] = { last: dep(f, 1), next: [dep(f, 5), dep(f, 9)].filter(Boolean) };
	}
	return out;
}

export function decodeError(data) {
	const f = String(data).split(FS);
	return { status: Number(f[0]), text: f[1] || "" };
}

export const STATUS_TEXT = {
	1: "No internet on phone",
	2: "Invalid API key",
	3: "API limit reached, retrying",
	4: "Trafiklab unavailable",
	5: "Unexpected data",
	6: "Add API key in phone settings",
	7: "Add stops in phone settings",
	8: "No live position for this trip",
	9: "Add tracking key in phone settings",
	10: "Phone app cannot load vehicle data",
	11: "Arrival times unavailable"
};
