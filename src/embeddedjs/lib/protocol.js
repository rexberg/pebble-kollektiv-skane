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
	const recs = String(data).split(RS);
	const h = recs[0].split(FS);
	const st = Number(h[10]);
	const posTs = Number(h[2]);
	return {
		tripId: h[0], status: Number(h[1]), posTs: Number(h[2]), fetchedAt: Number(h[3]), zoom: Number(h[4]),
		vx: Number(h[5]), vy: Number(h[6]), bearing: Number(h[7]), stopsAway: Number(h[8]), meters: Number(h[9]),
		passed: st === 1, atStop: st === 2, waiting: st === 3, nextName: h[11] || "", myName: h[12] || "",
		...decodePoints(recs, posTs)
	};
}

// Map points as parallel typed arrays, not one object per point: the XS slot heap is the watch's
// tightest memory, and a 60-stop route as objects costs ~8 KB of it. i-th point: xs[i], ys[i],
// fl[i] (POINT flags), ks[i] (trip stop index), ts[i] (epoch, 0 = unknown), names[i].
function decodePoints(recs, posTs) {
	let n = recs.length - 1;	// records after the header; avoid copying the array
	while (n > 0 && !recs[n]) n--;
	const out = { n, xs: new Int16Array(n), ys: new Int16Array(n), fl: new Uint8Array(n), ks: new Uint16Array(n),
		ts: new Int32Array(n), names: new Array(n) };
	for (let i = 0; i < n; i++) {
		const f = recs[i + 1].split(FS);
		out.xs[i] = Number(f[0]); out.ys[i] = Number(f[1]); out.fl[i] = Number(f[2]); out.ks[i] = Number(f[3] ?? i);
		out.names[i] = f[4] || "";
		out.ts[i] = f[5] ? posTs + Number(f[5]) : 0;
	}
	return out;
}

export const TRIP_STOP = { RT: 1, CANCELLED: 2, MINE: 4, FAV: 8 };

// -> { tripId, status, fetchedAt, n, names[], ts: Int32Array (epoch, 0 = unknown), fl: Uint8Array (TRIP_STOP) }
export function decodeTrip(data) {
	const recs = String(data).split(RS);
	const h = recs[0].split(FS);
	const base = Number(h[3]);
	const rows = recs.slice(1).filter(Boolean), n = rows.length;
	const t = { tripId: h[0], status: Number(h[1]), fetchedAt: Number(h[2]), n, names: new Array(n), ts: new Int32Array(n), fl: new Uint8Array(n) };
	for (let i = 0; i < n; i++) {
		const f = rows[i].split(FS);
		t.names[i] = f[0];
		t.ts[i] = f[1] !== "" && base ? base + Number(f[1]) : 0;
		t.fl[i] = Number(f[2]);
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
