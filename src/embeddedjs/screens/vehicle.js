// Screen 4: live vehicle position on a simplified route map.
// The phone sends route points already projected to map pixels (200 x 158 below the header).
import { header } from "../lib/ui";
import { STATUS, STATUS_TEXT, POINT } from "../lib/protocol";
import { nowSec, fit, clock } from "../lib/format";

const MAP_Y = 30, MAP_H = 158, BAR_Y = MAP_Y + MAP_H;
const REFRESH_MS = 15000, POPUP_MS = 3000, TAP_RADIUS = 18;

function distanceText(m) {
	if (m < 1000) return Math.max(10, Math.round(m / 10) * 10) + " m";
	return (m / 1000).toFixed(m < 10000 ? 1 : 0) + " km";
}

function ageText(sec) {
	if (sec < 60) return Math.max(0, Math.round(sec)) + " s ago";
	return Math.round(sec / 60) + " min ago";
}

export default function vehicleScreen(app, stopIdx, d) {
	let zoom = 0, refreshTimer, tickTimer;
	// Stop name pop-up: selected trip stop index (survives refreshes and zoom changes), its timer,
	// and where it was last drawn (tapping it dismisses it).
	let selK = -1, selTimer, popRect = null;
	const data = () => {
		const v = app.state.vehicle;
		return v && v.tripId === d.tripId ? v : null;
	};
	const request = () => app.requestVehicle(stopIdx, d.tripId, zoom);
	const hasMap = (v) => v && v.status === STATUS.OK && v.points.length;

	function hidePopup() {
		if (selTimer) clearTimeout(selTimer);
		selTimer = undefined;
		selK = -1;
	}

	function showStop(k) {
		hidePopup();
		selK = k;
		selTimer = setTimeout(() => { selTimer = undefined; selK = -1; app.redraw(); }, POPUP_MS);
		app.redraw();
	}

	// Select: next stop ahead of the vehicle first, then along the route, wrapping around.
	function cycle(v) {
		const pts = v.points;
		let i = pts.findIndex(p => p.k === selK);
		if (selK < 0 || i < 0) {
			i = pts.findIndex(p => !(p.flags & POINT.PASSED));
			if (i < 0) i = Math.max(0, pts.findIndex(p => p.flags & POINT.MINE));
		}
		else i = (i + 1) % pts.length;
		showStop(pts[i].k);
	}

	// "Passed 2 min ago" / "in 4 min" from the stop's time (0 = unknown).
	function when(p, now) {
		if (!p.t) return "";
		const min = Math.round((p.t - now) / 60);
		if (p.flags & POINT.PASSED) return min > -1 ? "just now" : -min + " min ago";
		if (min < 1) return "now";
		return min < 60 ? "in " + min + " min" : "at " + clock(p.t);
	}

	function popupText(v, p) {
		const title = p.name || "Stop " + (p.k + 1);
		const ahead = v.points.find(q => !(q.flags & POINT.PASSED));
		const w = when(p, nowSec());
		let sub;
		if (p.flags & POINT.PASSED) sub = (p.flags & POINT.MINE ? "Your stop - passed" : "Passed") + (w ? " " + w : "");
		else {
			const n = ahead ? p.k - ahead.k + 1 : 0;
			sub = p.flags & POINT.MINE ? "Your stop" : n === 1 ? "Next stop" : n + " stops ahead";
			if (w) sub += " - " + w;
		}
		if (p.flags & POINT.END) sub += p.k === 0 ? ", first stop" : ", last stop";
		return [title, sub];
	}

	function drawPopup(v, p) {
		const { render, W, fonts, colors } = app.ui;
		const [title, sub] = popupText(v, p);
		const t = fit(render, title, fonts.row, W - 20), u = fit(render, sub, fonts.small, W - 20);
		const w = Math.max(render.getTextWidth(t, fonts.row), render.getTextWidth(u, fonts.small)) + 12;
		const h = 38;
		const x = Math.max(4, Math.min(W - 4 - w, p.x - (w >> 1)));
		let y = p.y - 12 - h;	// above the stop, else below it, so the dot stays visible
		if (y < MAP_Y + 2) y = Math.min(BAR_Y - h - 2, p.y + 12);
		render.fillRectangle(colors.select, x - 2, y - 2, w + 4, h + 4);
		render.fillRectangle(colors.header, x, y, w, h);
		render.drawText(t, fonts.row, colors.headerFg, x + 6, y + 1);
		render.drawText(u, fonts.small, colors.select, x + 6, y + 21);
		popRect = { x: x - 2, y: y - 2, w: w + 4, h: h + 4 };
	}

	function drawMap(v) {
		const { render, W, fonts, colors } = app.ui;
		const pts = v.points.map(p => ({ ...p, y: p.y + MAP_Y }));
		const vx = v.vx, vy = v.vy + MAP_Y;

		// Route: upcoming in line colour, passed in grey (including the stretch up to the vehicle).
		for (let i = 0; i + 1 < pts.length; i++)
			render.drawLine(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y,
				pts[i + 1].flags & POINT.PASSED ? colors.line : colors.badge, 3);
		let lastPassed = -1;
		pts.forEach((p, i) => { if (p.flags & POINT.PASSED) lastPassed = i; });
		if (lastPassed >= 0) render.drawLine(pts[lastPassed].x, pts[lastPassed].y, vx, vy, colors.line, 3);

		// Stops
		let mine = null;
		for (const p of pts) {
			if (p.flags & POINT.MINE) { mine = p; continue; }
			const r = p.flags & POINT.END ? 4 : 3;
			render.drawCircle(p.flags & POINT.PASSED ? colors.line : colors.fg, p.x, p.y, r);
			render.drawCircle(colors.bg, p.x, p.y, r - 2);
		}
		if (mine) {
			render.drawCircle(colors.cancel, mine.x, mine.y, 7);
			render.drawCircle(colors.bg, mine.x, mine.y, 4);
		}

		// Vehicle: heading tick, then dot on top.
		if (v.bearing >= 0) {
			const a = v.bearing * Math.PI / 180;
			render.drawLine(vx, vy, Math.round(vx + Math.sin(a) * 14), Math.round(vy - Math.cos(a) * 14), colors.fg, 3);
		}
		render.drawCircle(colors.bg, vx, vy, 8);
		render.drawCircle(colors.vehicle, vx, vy, 6);

		// Selected stop: cyan ring, plus its pop-up (which replaces the permanent label).
		popRect = null;
		const sel = selK >= 0 ? pts.find(p => p.k === selK) : null;
		if (sel) {
			render.drawCircle(colors.select, sel.x, sel.y, 9);
			render.drawCircle(colors.bg, sel.x, sel.y, 6);
			render.drawCircle(sel.flags & POINT.MINE ? colors.cancel : colors.fg, sel.x, sel.y, 3);
			drawPopup(v, sel);
			return;
		}

		// Label for my stop, kept inside the map area.
		if (mine && v.myName) {
			const f = fonts.smallBold;
			const label = fit(render, v.myName, f, 110);
			const w = render.getTextWidth(label, f) + 6;
			// Centred above the stop (below if no room), so it doesn't hide neighbouring stops on the line.
			let x = Math.max(2, Math.min(W - 2 - w, mine.x - (w >> 1)));
			let y = mine.y - 9 - f.height;
			if (y < MAP_Y + 2) y = mine.y + 9;
			render.fillRectangle(colors.bg, x, y, w, f.height);
			render.drawText(label, f, colors.cancel, x + 3, y);
		}
	}

	function statusBar(v, now) {
		const { render, W, fonts, colors } = app.ui;
		render.fillRectangle(colors.line, 0, BAR_Y, W, 1);
		let top, bottom = "", bottomColor = colors.muted;
		if (!v) top = app.link.connected ? "Locating vehicle..." : "Phone not connected";
		else if (v.status !== STATUS.OK) top = STATUS_TEXT[v.status] ?? "Tracking unavailable";
		else {
			if (v.atStop) top = "At your stop";
			else if (v.passed) top = "Passed your stop";
			else if (v.waiting) top = "Not on its way yet";
			else top = (v.stopsAway === 1 ? "Next stop is yours" : v.stopsAway + " stops away") + " - " + distanceText(v.meters);
			const age = now - v.posTs;
			if (age > 90) { bottom = "Position " + ageText(age).replace(" ago", " old"); bottomColor = colors.late; }
			else bottom = (v.nextName ? "Next: " + v.nextName + "  " : "") + ageText(age);
		}
		render.drawText(fit(render, top, fonts.row, W - 12), fonts.row, colors.fg, 6, BAR_Y + 1);
		if (bottom) render.drawText(fit(render, bottom, fonts.small, W - 12), fonts.small, bottomColor, 6, BAR_Y + 21);
	}

	return {
		name: "vehicle",
		onEnter() {
			request();
			refreshTimer = setInterval(request, REFRESH_MS);
			tickTimer = setInterval(() => app.redraw(), 5000);
		},
		onExit() {
			clearInterval(refreshTimer);
			clearInterval(tickTimer);
			hidePopup();
		},
		onReconnect: request,
		draw() {
			const { ui } = app;
			const { render, W, H, colors } = ui;
			const v = data(), now = nowSec();
			render.fillRectangle(colors.bg, 0, 0, W, H);
			header(ui, d.line + "  " + d.dest.replace(/ via .*$/i, ""));
			if (hasMap(v)) drawMap(v);
			statusBar(v, now);
		},
		onButton(type, recognizer) {
			if (type === "back") app.pop();
			else if (type === "up" && zoom !== 1) { zoom = 1; request(); }	// whole route
			else if (type === "down" && zoom !== 0) { zoom = 0; request(); }	// near my stop
			else if (type === "select" && recognizer === "long") request();	// refresh now
			else if (type === "select") {
				const v = data();
				if (hasMap(v)) cycle(v);
				else request();
			}
		},
		// Tap a stop to name it; tap the pop-up to dismiss it; tap anywhere else to toggle zoom.
		onTap(x, y) {
			const v = data();
			if (popRect && x >= popRect.x && x < popRect.x + popRect.w && y >= popRect.y && y < popRect.y + popRect.h) {
				hidePopup();
				app.redraw();
				return;
			}
			if (hasMap(v) && y >= MAP_Y && y < BAR_Y) {
				let best = null, bd = TAP_RADIUS * TAP_RADIUS;
				for (const p of v.points) {
					const dx = p.x - x, dy = p.y + MAP_Y - y, dd = dx * dx + dy * dy;
					if (dd <= bd) { bd = dd; best = p; }
				}
				if (best) { showStop(best.k); return; }
			}
			zoom = zoom ? 0 : 1;
			request();
		}
	};
}
