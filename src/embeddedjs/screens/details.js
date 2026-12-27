// Screen 3: details for one departure (snapshot taken when opened; countdown stays live).
// Action rows (Up/Down to choose, Select to open): "Arrives" -> stops & arrivals, "Vehicle" -> map.
import { header, HEADER_H } from "../lib/ui";
import { nowSec, clock, countdown, delayText, fit } from "../lib/format";
import { STATUS } from "../lib/protocol";
import * as cache from "../lib/cache";

const ROW_H = 21;

export default function detailsScreen(app, stopIdx, d) {
	let tick, actionIdx = 0, actionRows = [];
	// A live departure with a trip id has a vehicle in the GTFS-RT feed (verified against live data).
	const trackable = () => app.state.tracking && d.rt && !d.cancelled && !!d.tripId;
	const stopName = () => app.state.boards[stopIdx]?.stopName ?? app.state.stops[stopIdx] ?? "";
	const trip = () => (app.state.trip?.tripId === d.tripId ? app.state.trip : null);
	const request = () => { if (d.tripId) app.requestTrip(stopIdx, d.tripId); };

	// Arrival at the destination: picked by the user, else a favourite stop on the route, else the end.
	function arrival() {
		const t = trip();
		if (!d.tripId) return { text: "-" };
		if (!t) return { text: "..." };
		if (t.status !== STATUS.OK || t.n < 2) return { text: "Unavailable" };
		const i = cache.destIndex(t, stopName(), d);
		return { text: t.names[i], time: t.ts[i] ? clock(t.ts[i]) : "" };
	}

	function actions() {
		const list = [];
		if (d.tripId) list.push(() => app.openTrip(stopIdx, d));
		if (trackable()) list.push(() => app.openVehicle(stopIdx, d));
		return list;
	}

	return {
		name: "details",
		onEnter() {
			request();
			tick = setInterval(() => app.redraw(), 10000);
		},
		onExit() { clearInterval(tick); },
		onReconnect: request,
		draw() {
			const { ui } = app;
			const { render, W, H, fonts, colors } = ui;
			const now = nowSec();
			render.fillRectangle(colors.bg, 0, 0, W, H);
			header(ui, d.dest, undefined, undefined, d.line);
			const c = countdown(d.pred, now);
			let status, sc = colors.fg;
			if (d.departed) { const m = Math.round((now - d.pred) / 60); status = m < 1 ? "Departed just now" : `Departed ${m} min ago`; sc = colors.muted; }
			else if (d.cancelled) { status = "CANCELLED"; sc = colors.cancel; }
			else if (!d.rt) status = "Scheduled (no live data)";
			else if (Math.abs(d.delay) >= 60) { status = "Late " + delayText(d.delay); sc = colors.late; }
			else status = "On time";
			const acts = actions();
			actionIdx = Math.max(0, Math.min(actionIdx, acts.length - 1));
			const arr = arrival();
			let a = 0;
			const rows = [
				["Stop", stopName().split(" → ")[0]],	// a trip entry is "Origin → Destination"
				d.departed ? ["Departed", clock(d.pred)] : ["Departs", c.small ? `in ${c.big} min` : c.big],
				["Scheduled", clock(d.sched)],
				["Expected", d.rt ? clock(d.pred) : "-"],
				["Platform", d.platform || "-"],
				d.num ? ["Train", d.num] : null,
				d.tripId ? ["Arrives", arr.text, a++, arr.time] : ["Arrives", "-"],
				["Vehicle", trackable() ? "Track  >" : !app.state.tracking ? "Add key on phone" : "No live position", trackable() ? a++ : undefined]
			];
			let y = HEADER_H + 2;
			render.drawText(fit(render, status, fonts.row, W - 12), fonts.row, sc, 6, y);
			y += 22;
			actionRows = [];
			for (const row of rows) {
				if (!row) continue;
				const [label, value, action, right] = row;
				const isAction = action !== undefined;
				if (isAction) {
					actionRows.push({ y, i: action });
					render.fillRectangle(action === actionIdx ? colors.select : colors.bg, 0, y, W, ROW_H);
					if (action !== actionIdx) render.fillRectangle(colors.line, 76, y + ROW_H - 2, W - 80, 1);	// underline: selectable
				}
				render.drawText(label, fonts.small, colors.muted, 6, y + 3);
				let maxW = W - 80;
				if (right) {
					const rw = render.getTextWidth(right, fonts.row);
					render.drawText(right, fonts.row, colors.fg, W - 4 - rw, y);
					maxW -= rw + 6;
				}
				render.drawText(fit(render, String(value), fonts.row, maxW), fonts.row, colors.fg, 76, y);
				y += ROW_H;
			}
		},
		onButton(type) {
			const acts = actions();
			if (type === "up" && acts.length) { actionIdx = (actionIdx - 1 + acts.length) % acts.length; app.redraw(); }
			else if (type === "down" && acts.length) { actionIdx = (actionIdx + 1) % acts.length; app.redraw(); }
			else if (type === "select" && acts.length) acts[actionIdx]();
			else if (type === "back" || type === "select") app.pop();
		},
		onTap(x, y) {
			const hit = actionRows.find(r => y >= r.y && y < r.y + ROW_H);
			if (hit) actions()[hit.i]?.();
			else app.pop();
		}
	};
}
