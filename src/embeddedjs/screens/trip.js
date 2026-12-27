// Screen: the rest of a trip from my stop with expected arrival times. Select a stop to make it
// the destination for this stop + line + direction ("Arrives Triangeln 11:52" in details).
import { header, centered, HEADER_SUB_H } from "../lib/ui";
import { STATUS, STATUS_TEXT, TRIP_STOP } from "../lib/protocol";
import { nowSec, clock, fit } from "../lib/format";
import * as cache from "../lib/cache";

const TOP = HEADER_SUB_H, ROW = 34, REFRESH_MS = 60000;

export default function tripScreen(app, stopIdx, d) {
	let sel = -1, scroll = 0, refreshTimer, tickTimer;
	const visible = Math.floor((app.ui.H - TOP) / ROW);
	const stopName = () => app.state.boards[stopIdx]?.stopName ?? app.state.stops[stopIdx] ?? "";
	const trip = () => (app.state.trip?.tripId === d.tripId ? app.state.trip : null);
	const request = () => app.requestTrip(stopIdx, d.tripId);

	function when(t, now) {
		if (!t) return "";
		const min = Math.round((t - now) / 60);
		if (min < 0) return "passed";
		if (min < 1) return "now";
		return min < 60 ? "in " + min + " min" : "";
	}

	function choose(t, i) {
		// Choosing my own stop or the default (favourite stop / end of line) clears the picked one.
		cache.saveDest(stopName(), d, i === 0 || i === cache.defaultDest(t) ? "" : t.names[i]);
		app.pop();
	}

	return {
		name: "trip",
		onEnter() {
			// Details has usually just loaded this trip: decoding a second copy can exhaust the chunk heap.
			const t = trip();
			if (!t || nowSec() - t.fetchedAt > 30) request();
			refreshTimer = setInterval(request, REFRESH_MS);
			tickTimer = setInterval(() => app.redraw(), 10000);
		},
		onExit() {
			clearInterval(refreshTimer);
			clearInterval(tickTimer);
		},
		onReconnect: request,
		draw() {
			const { ui } = app;
			const { render, W, H, fonts, colors } = ui;
			const t = trip(), now = nowSec();
			render.fillRectangle(colors.bg, 0, 0, W, H);
			// Which departure this is: "Departs 12:58 from Malmö C", plus the Select hint if it fits.
			let sub = (d.departed ? "Left " : "Departs ") + clock(d.pred) + " from " + stopName().split(" → ")[0], subBg;
			if (render.getTextWidth(sub + " - Select: dest.", fonts.small) <= W - 12) sub += " - Select: dest.";
			if (t && t.status !== STATUS.OK) { sub = STATUS_TEXT[t.status] ?? "Error"; subBg = colors.stale; }
			header(ui, d.dest.replace(/ via .*$/i, ""), fit(render, sub, fonts.small, W - 12), subBg, d.line);
			if (!t) { centered(ui, ["Loading stops..."], 100); return; }
			const n = t.n;
			if (!n) { centered(ui, ["No stop list for", "this trip"], 90); return; }
			const destIdx = cache.destIndex(t, stopName(), d);
			if (sel < 0) sel = destIdx < n - 1 ? destIdx : Math.min(1, n - 1);	// start on the destination (unless it's just the end)
			sel = Math.max(0, Math.min(sel, n - 1));
			if (sel < scroll) scroll = sel;
			if (sel >= scroll + visible) scroll = sel - visible + 1;
			for (let i = 0; i < visible && scroll + i < n; i++) {
				const k = scroll + i, y = TOP + i * ROW, f = t.fl[k], ts = t.ts[k];
				const mine = f & TRIP_STOP.MINE, cancelled = f & TRIP_STOP.CANCELLED, isDest = k === destIdx && !mine;
				if (k === sel) render.fillRectangle(colors.select, 0, y, W, ROW);
				const time = ts ? (f & TRIP_STOP.RT ? "" : "~") + clock(ts) : "--:--";
				const tw = render.getTextWidth(time, fonts.row);
				const c = cancelled ? colors.muted : colors.fg;
				render.drawText(time, fonts.row, c, W - 6 - tw, y + 1);
				render.drawText(fit(render, t.names[k], fonts.row, W - 16 - tw), fonts.row, c, 6, y - 1);
				let small = mine ? "Your stop - departs " + (when(ts, now) || clock(ts)) : when(ts, now);
				let smallColor = colors.muted;
				if (cancelled) { small = "Cancelled"; smallColor = colors.cancel; }
				else if (isDest) { small = "Destination" + (small ? " - " + small : ""); smallColor = colors.header; }
				else if (f & TRIP_STOP.FAV) small = "Favourite" + (small ? " - " + small : "");
				if (small) render.drawText(fit(render, small, fonts.smallBold, W - 16 - tw), fonts.smallBold, smallColor, 6, y + 17);
				if (isDest) render.fillRectangle(colors.header, 0, y + 2, 3, ROW - 4);	// marker bar
				render.fillRectangle(colors.line, 0, y + ROW - 1, W, 1);
			}
			if (scroll + visible < n) render.fillRectangle(colors.muted, W - 3, H - 6, 3, 6);	// more below
		},
		// No reference to the trip is kept here, so the old one can be freed while a new one is decoded.
		onButton(type, recognizer) {
			const t = trip(), n = t?.n ?? 0;
			if (type === "up" && n) { sel = Math.max(0, sel - 1); app.redraw(); }
			else if (type === "down" && n) { sel = Math.min(n - 1, sel + 1); app.redraw(); }
			else if (type === "select" && recognizer === "long") request();
			else if (type === "select" && n) choose(t, sel);
			else if (type === "back") app.pop();
		},
		onTap(x, y) {
			const t = trip();
			if (y < TOP || !t) return;
			const k = scroll + Math.floor((y - TOP) / ROW);
			if (k < t.n) choose(t, k);
		}
	};
}
