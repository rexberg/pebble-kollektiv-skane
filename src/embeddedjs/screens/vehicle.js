// Screen 4: live vehicle position on a simplified route map.
// The phone sends route points already projected to map pixels (200 x 158 below the header).
import { header, HEADER_H } from "../lib/ui";
import { STATUS, STATUS_TEXT, POINT } from "../lib/protocol";
import { nowSec, fit, clock } from "../lib/format";

const MAP_Y = HEADER_H, MAP_H = 154, BAR_Y = MAP_Y + MAP_H;	// MAP_H must match the phone's MAP_BOX.h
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
	const hasMap = (v) => v && v.status === STATUS.OK && v.n > 0;
	// Points are parallel typed arrays (see decodeVehicle): index helpers instead of objects.
	const indexOfK = (v, k) => { for (let i = 0; i < v.n; i++) if (v.ks[i] === k) return i; return -1; };
	const firstAhead = (v) => { for (let i = 0; i < v.n; i++) if (!(v.fl[i] & POINT.PASSED)) return i; return -1; };
	const mineIndex = (v) => { for (let i = 0; i < v.n; i++) if (v.fl[i] & POINT.MINE) return i; return -1; };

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
		let i = selK >= 0 ? indexOfK(v, selK) : -1;
		if (i < 0) {
			i = firstAhead(v);
			if (i < 0) i = Math.max(0, mineIndex(v));
		}
		else i = (i + 1) % v.n;
		showStop(v.ks[i]);
	}

	// "Passed 2 min ago" / "in 4 min" from the stop's time (0 = unknown).
	function when(v, i, now) {
		const t = v.ts[i];
		if (!t) return "";
		const min = Math.round((t - now) / 60);
		if (v.fl[i] & POINT.PASSED) return min > -1 ? "just now" : -min + " min ago";
		if (min < 1) return "now";
		return min < 60 ? "in " + min + " min" : "at " + clock(t);
	}

	function popupText(v, i) {
		const f = v.fl[i], k = v.ks[i];
		const title = v.names[i] || "Stop " + (k + 1);
		const ahead = firstAhead(v);
		const w = when(v, i, nowSec());
		let sub;
		if (f & POINT.PASSED) sub = (f & POINT.MINE ? "Your stop - passed" : "Passed") + (w ? " " + w : "");
		else {
			const n = ahead >= 0 ? k - v.ks[ahead] + 1 : 0;
			sub = f & POINT.MINE ? "Your stop" : n === 1 ? "Next stop" : n + " stops ahead";
			if (w) sub += " - " + w;
		}
		if (f & POINT.END) sub += k === 0 ? ", first stop" : ", last stop";
		return [title, sub];
	}

	function drawPopup(v, i) {
		const { render, W, fonts, colors } = app.ui;
		const px = v.xs[i], py = v.ys[i] + MAP_Y;
		const [title, sub] = popupText(v, i);
		const t = fit(render, title, fonts.row, W - 20), u = fit(render, sub, fonts.small, W - 20);
		const w = Math.max(render.getTextWidth(t, fonts.row), render.getTextWidth(u, fonts.small)) + 12;
		const h = 38;
		const x = Math.max(4, Math.min(W - 4 - w, px - (w >> 1)));
		let y = py - 12 - h;	// above the stop, else below it, so the dot stays visible
		if (y < MAP_Y + 2) y = Math.min(BAR_Y - h - 2, py + 12);
		render.fillRectangle(colors.select, x - 2, y - 2, w + 4, h + 4);
		render.fillRectangle(colors.header, x, y, w, h);
		render.drawText(t, fonts.row, colors.headerFg, x + 6, y + 1);
		render.drawText(u, fonts.small, colors.select, x + 6, y + 21);
		popRect = { x: x - 2, y: y - 2, w: w + 4, h: h + 4 };
	}

	function drawMap(v) {
		const { render, W, fonts, colors } = app.ui;
		const { n, xs, ys, fl } = v;
		const vx = v.vx, vy = v.vy + MAP_Y;

		// Route: upcoming in line colour, passed in grey (including the stretch up to the vehicle).
		let lastPassed = -1;
		for (let i = 0; i < n; i++) {
			if (fl[i] & POINT.PASSED) lastPassed = i;
			if (i + 1 < n)
				render.drawLine(xs[i], ys[i] + MAP_Y, xs[i + 1], ys[i + 1] + MAP_Y, fl[i + 1] & POINT.PASSED ? colors.line : colors.badge, 3);
		}
		if (lastPassed >= 0) render.drawLine(xs[lastPassed], ys[lastPassed] + MAP_Y, vx, vy, colors.line, 3);

		// Stops
		let mine = -1;
		for (let i = 0; i < n; i++) {
			if (fl[i] & POINT.MINE) { mine = i; continue; }
			const r = fl[i] & POINT.END ? 4 : 3;
			render.drawCircle(fl[i] & POINT.PASSED ? colors.line : colors.fg, xs[i], ys[i] + MAP_Y, r);
			render.drawCircle(colors.bg, xs[i], ys[i] + MAP_Y, r - 2);
		}
		if (mine >= 0) {
			render.drawCircle(colors.cancel, xs[mine], ys[mine] + MAP_Y, 7);
			render.drawCircle(colors.bg, xs[mine], ys[mine] + MAP_Y, 4);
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
		const sel = selK >= 0 ? indexOfK(v, selK) : -1;
		if (sel >= 0) {
			const sx = xs[sel], sy = ys[sel] + MAP_Y;
			render.drawCircle(colors.select, sx, sy, 9);
			render.drawCircle(colors.bg, sx, sy, 6);
			render.drawCircle(fl[sel] & POINT.MINE ? colors.cancel : colors.fg, sx, sy, 3);
			drawPopup(v, sel);
			return;
		}

		// Label for my stop, kept inside the map area.
		if (mine >= 0 && v.myName) {
			const f = fonts.smallBold;
			const mx = xs[mine], my = ys[mine] + MAP_Y;
			const label = fit(render, v.myName, f, 110);
			const w = render.getTextWidth(label, f) + 6;
			// Centred above the stop (below if no room), so it doesn't hide neighbouring stops on the line.
			let x = Math.max(2, Math.min(W - 2 - w, mx - (w >> 1)));
			let y = my - 9 - f.height;
			if (y < MAP_Y + 2) y = my + 9;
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
			header(ui, d.dest.replace(/ via .*$/i, ""), undefined, undefined, d.line);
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
				let best = -1, bd = TAP_RADIUS * TAP_RADIUS;
				for (let i = 0; i < v.n; i++) {
					const dx = v.xs[i] - x, dy = v.ys[i] + MAP_Y - y, dd = dx * dx + dy * dy;
					if (dd <= bd) { bd = dd; best = i; }
				}
				if (best >= 0) { showStop(v.ks[best]); return; }
			}
			zoom = zoom ? 0 : 1;
			request();
		}
	};
}
