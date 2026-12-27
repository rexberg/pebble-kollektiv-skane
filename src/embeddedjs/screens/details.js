// Screen 3: details for one departure (snapshot taken when opened; countdown stays live).
import { header } from "../lib/ui";
import { nowSec, clock, countdown, delayText, fit } from "../lib/format";

export default function detailsScreen(app, stopIdx, d) {
	let tick;
	// A live departure with a trip id has a vehicle in the GTFS-RT feed (verified against live data).
	const trackable = () => app.state.tracking && d.rt && !d.cancelled && !!d.tripId;
	return {
		name: "details",
		onEnter() { tick = setInterval(() => app.redraw(), 10000); },
		onExit() { clearInterval(tick); },
		draw() {
			const { ui, state } = app;
			const { render, W, H, fonts, colors } = ui;
			const now = nowSec();
			render.fillRectangle(colors.bg, 0, 0, W, H);
			header(ui, d.line + "  " + d.dest);
			const c = countdown(d.pred, now);
			let status, sc = colors.fg;
			if (d.departed) { const m = Math.round((now - d.pred) / 60); status = m < 1 ? "Departed just now" : `Departed ${m} min ago`; sc = colors.muted; }
			else if (d.cancelled) { status = "CANCELLED"; sc = colors.cancel; }
			else if (!d.rt) status = "Scheduled (no live data)";
			else if (Math.abs(d.delay) >= 60) { status = "Late " + delayText(d.delay); sc = colors.late; }
			else status = "On time";
			const rows = [
				["Stop", state.boards[stopIdx]?.stopName ?? state.stops[stopIdx] ?? ""],
				d.departed ? ["Departed", clock(d.pred)] : ["Departs", c.small ? `in ${c.big} min` : c.big],
				["Scheduled", clock(d.sched)],
				["Expected", d.rt ? clock(d.pred) : "-"],
				["Delay", d.rt ? (delayText(d.delay) || "0 min") : "unknown"],
				["Platform", d.platform || "-"],
				d.num ? ["Train", d.num] : null,
				["Vehicle", trackable() ? "Track  >" : !app.state.tracking ? "Add key on phone" : "No live position", trackable()]
			];
			let y = 32;
			render.drawText(fit(render, status, fonts.row, W - 12), fonts.row, sc, 6, y);
			y += 22;
			for (const row of rows) {
				if (!row) continue;
				const [label, value, action] = row;
				if (action) render.fillRectangle(colors.select, 0, y, W, 21);
				render.drawText(label, fonts.small, colors.muted, 6, y + 3);
				render.drawText(fit(render, String(value), fonts.row, W - 80), fonts.row, colors.fg, 76, y);
				y += 21;
			}
		},
		onButton(type) {
			if (type === "select" && trackable()) app.openVehicle(stopIdx, d);
			else if (type === "back" || type === "select") app.pop();
		},
		onTap(x, y) {
			if (trackable() && y > app.ui.H - 50) app.openVehicle(stopIdx, d);
			else app.pop();
		}
	};
}
