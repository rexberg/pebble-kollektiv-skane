// Kollektiv Skåne - watch app entry point. Renders only; the phone does all data work.
import PebbleButton from "pebble/button";
import Link from "./lib/messaging";
import * as cache from "./lib/cache";
import { TYPE, FS_CHAR, decodeStops, decodeBoard, decodeError, decodeVehicle, decodeSummary, decodeTrip } from "./lib/protocol";
import { createUI } from "./lib/ui";
import stopsScreen from "./screens/stops";
import boardScreen from "./screens/board";
import detailsScreen from "./screens/details";
import vehicleScreen from "./screens/vehicle";
import tripScreen from "./screens/trip";

const ui = createUI();
const stack = [];
let autoOpened = false;

const state = {
	stops: [], stopsLoaded: false, boards: {}, refreshSec: 30,
	autoOpen: true, showPlatform: true, showDelay: true, demo: false, tracking: false, error: 0,
	vehicle: null, summary: {}, trip: null
};

function applyStops(data, fromCache) {
	const s = decodeStops(data);
	const changed = s.stops.join("\n") !== state.stops.join("\n");
	Object.assign(state, s, { stopsLoaded: true });
	if (!fromCache) state.error = 0;
	if (changed) {
		state.boards = {};
		state.summary = {};
		// Stop indices changed: drop back to the root list.
		while (stack.length > 1) pop();
	}
	if (!autoOpened && stack.length === 1 && state.stops.length &&
		(state.stops.length === 1 || state.autoOpen)) {
		autoOpened = true;
		app.openBoard(0);
	}
}

const link = new Link({
	onMessage(type, data) {
		if (type === TYPE.STOPS) {
			const before = top();
			applyStops(data, false);
			cache.saveStops(data);
			// The phone sends its stops when its JS starts: a request written before then was lost,
			// so let the open screen ask again (the list's previews, the board). An auto-opened board
			// has just asked.
			if (top() === before) top()?.onReconnect?.();
		}
		else if (type === TYPE.BOARD) {
			const b = decodeBoard(data);
			const prev = state.boards[b.stopIdx];
			// Keep cached rows when the phone reports an error without data.
			if (b.status && !b.rows.length && prev) Object.assign(prev, { status: b.status });
			else state.boards[b.stopIdx] = b;
			if (b.rows.length && b.stopName) cache.saveBoard(b.stopName, data);
			state.error = 0;
		}
		else if (type === TYPE.TRIP) {
			state.trip = null;	// let the old one be collected while decoding (tight heap)
			state.trip = decodeTrip(data);
		}
		else if (type === TYPE.SUMMARY) {
			state.summary = decodeSummary(data);
		}
		else if (type === TYPE.VEHICLE) {
			state.vehicle = null;	// let the old one be collected while decoding (tight heap)
			state.vehicle = decodeVehicle(data);
		}
		else if (type === TYPE.ERROR) {
			state.error = decodeError(data).status;
		}
		redraw();
	},
	onConnect() {
		link.send(TYPE.REQ_STOPS);
		top()?.onReconnect?.();
		redraw();
	},
	onDisconnect() { redraw(); }
});

const top = () => stack[stack.length - 1];

// The header clock: redraw at every minute boundary (screens' own ticks aren't minute-aligned).
function scheduleMinute() {
	setTimeout(() => { redraw(); scheduleMinute(); }, (60 - (Date.now() / 1000) % 60) * 1000 + 50);
}
scheduleMinute();

function push(screen) {
	top()?.onExit?.();
	// The map needs the most memory: drop the arrival list meanwhile (details re-requests it on return).
	if (screen.name === "vehicle") state.trip = null;
	stack.push(screen);
	screen.onEnter?.();
	redraw();
}

function pop() {
	if (stack.length <= 1) { watch.exit?.(); return; }
	const s = stack.pop();
	s.onExit?.();
	// Free per-screen data on the watch's tight heap once nothing on the stack needs it.
	if (s.name === "vehicle") state.vehicle = null;
	if (s.name === "details") state.trip = null;
	top()?.onEnter?.();
	redraw();
}

let pending = false;
function redraw() {
	if (pending) return;
	pending = true;
	setTimeout(() => {
		pending = false;
		const s = top();
		if (!s) return;
		ui.render.begin();
		try { s.draw(); }
		catch (e) { console.log("draw error: " + e + " " + e.stack); }
		ui.render.end();
	}, 50);
}

const app = {
	ui, state, link, redraw, pop,
	openBoard(i) {
		// Keep only the open stop's board in memory (the slot heap is tight); others stay in localStorage.
		const keep = state.boards[i];
		state.boards = {};
		if (keep) state.boards[i] = keep;
		else {
			const cached = state.stops[i] && cache.loadBoard(state.stops[i]);
			if (cached) try { state.boards[i] = decodeBoard(cached); } catch {}
		}
		push(boardScreen(app, i));
	},
	openDetails(i, row) { push(detailsScreen(app, i, row)); },
	openVehicle(i, row) { push(vehicleScreen(app, i, row)); },
	requestVehicle(i, tripId, zoom) { link.send(TYPE.REQ_VEHICLE, i + FS_CHAR + tripId + FS_CHAR + zoom); },
	requestBoard(i) { link.send(TYPE.REQ_BOARD, String(i)); },
	openTrip(i, row) { push(tripScreen(app, i, row)); },
	requestTrip(i, tripId) { link.send(TYPE.REQ_TRIP, i + FS_CHAR + tripId); },
	requestSummary(first) { link.send(TYPE.REQ_SUMMARY, String(first)); },
	refreshStops() { link.send(TYPE.REQ_STOPS); }
};

// Backlight: re-arm the system's interaction light (keeps the user's backlight and ambient-light
// settings) until 20 s after the last press or tap; taps alone don't light it. Launch memory is
// tight (tools/archive-budget.js), so this is kept small. Called with t=1 by its own timer.
let litUntil = 0, lit = 0;
function keepLit(t) {
	if (!t) litUntil = Date.now() + 20000;
	if (t || !lit) { watch.light(); lit = Date.now() < litUntil ? setTimeout(() => keepLit(1), 1500) : 0; }
}

// Buttons: up/down repeat, select single + long (refresh). Back handled separately.
new PebbleButton({
	types: ["up", "down", "select"],
	single: { repeat: 200 },
	long: { delay: 600 },
	onPush(pushed, type, recognizer) {
		if (pushed) { keepLit(); top()?.onButton?.(type, recognizer); }
	}
});
new PebbleButton({
	type: "back",
	single: true,
	onPush(pushed, type, recognizer) {
		if (pushed && recognizer === "single") { keepLit(); top()?.onButton?.("back", "single"); }
	}
});

// Touch: a tap is a touch-down followed by lift-off without much movement.
try {
	let down = null, last = null;
	const touch = new device.sensor.Touch({
		onSample() {
			const pts = this.sample();
			if (pts?.length) {
				last = pts[0];
				down ??= { x: last.x, y: last.y };
			}
			else if (down) {
				keepLit();
				if (last && Math.abs(last.x - down.x) < 15 && Math.abs(last.y - down.y) < 15)
					top()?.onTap?.(down.x, down.y);
				down = last = null;
			}
		}
	});
}
catch (e) {
	console.log("touch unavailable: " + e);
}

// Start from cache so something useful shows immediately, even offline.
stack.push(stopsScreen(app));
const cachedStops = cache.loadStops();
if (cachedStops) try { applyStops(cachedStops, true); } catch (e) { console.log("bad cache: " + e); }
redraw();
