// Watch side of protocol v1 (see src/pkjs/protocol.js). Pure: no Pebble imports.
export const VER = 1;
export const TYPE = { STOPS: 1, BOARD: 2, ERROR: 3, VEHICLE: 4, SUMMARY: 5, REQ_STOPS: 10, REQ_BOARD: 11, REQ_VEHICLE: 12, REQ_SUMMARY: 13 };
export const STATUS = { OK: 0, NO_NET: 1, BAD_KEY: 2, QUOTA: 3, SERVER: 4, BAD_DATA: 5, NO_KEY: 6, NO_STOPS: 7, NO_VEHICLE: 8, NO_RT_KEY: 9, NO_BINARY: 10 };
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
				tripId: f[8] || "", num: f[9] || ""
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
		points: recs.slice(1).filter(Boolean).map(r => {
			const f = r.split(FS);
			const dt = f[5];
			return { x: Number(f[0]), y: Number(f[1]), flags: Number(f[2]), k: Number(f[3] ?? 0), name: f[4] || "",
				t: dt ? posTs + Number(dt) : 0 };
		})
	};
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
	10: "Phone app cannot load vehicle data"
};
