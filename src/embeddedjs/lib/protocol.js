// Watch side of protocol v1 (see src/pkjs/protocol.js). Pure: no Pebble imports.
export const VER = 1;
export const TYPE = { STOPS: 1, BOARD: 2, ERROR: 3, REQ_STOPS: 10, REQ_BOARD: 11 };
export const STATUS = { OK: 0, NO_NET: 1, BAD_KEY: 2, QUOTA: 3, SERVER: 4, BAD_DATA: 5, NO_KEY: 6, NO_STOPS: 7 };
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
				platform: f[5], rt: !!(fl & 1), cancelled: !!(fl & 2), hasTrip: !!(fl & 4), mode: f[7],
				num: f[9] || ""
			};
		})
	};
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
	7: "Add stops in phone settings"
};
