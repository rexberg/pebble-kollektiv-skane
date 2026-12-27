// Screen 4: live vehicle position on a simplified route map.
// The phone sends route points already projected to map pixels (200 x 158 below the header).
import { header } from "../lib/ui";
import { STATUS, STATUS_TEXT, POINT } from "../lib/protocol";
import { nowSec, fit } from "../lib/format";

const MAP_Y = 30, MAP_H = 158, BAR_Y = MAP_Y + MAP_H;
const REFRESH_MS = 15000;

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
	const data = () => {
		const v = app.state.vehicle;
		return v && v.tripId === d.tripId ? v : null;
	};
	const request = () => app.requestVehicle(stopIdx, d.tripId, zoom);

	function drawMap(v) {
		const { render, W, fonts, colors } = app.ui;
		const pts = v.points.map(p => ({ x: p.x, y: p.y + MAP_Y, flags: p.flags }));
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

		// Label for my stop, kept inside the map area.
		if (mine && v.myName) {
			const f = fonts.smallBold;
			const label = fit(render, v.myName.replace(/^Malmö /, ""), f, 110);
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
			else bottom = (v.nextName ? "Next: " + v.nextName.replace(/^Malmö /, "") + "  " : "") + ageText(age);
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
		},
		onReconnect: request,
		draw() {
			const { ui } = app;
			const { render, W, H, colors } = ui;
			const v = data(), now = nowSec();
			render.fillRectangle(colors.bg, 0, 0, W, H);
			header(ui, d.line + "  " + d.dest.replace(/ via .*$/i, ""));
			if (v && v.status === STATUS.OK && v.points.length) drawMap(v);
			statusBar(v, now);
		},
		onButton(type, recognizer) {
			if (type === "back") app.pop();
			else if (type === "up" && zoom !== 1) { zoom = 1; request(); }	// whole route
			else if (type === "down" && zoom !== 0) { zoom = 0; request(); }	// near my stop
			else if (type === "select") request();
		},
		onTap() {
			zoom = zoom ? 0 : 1;
			request();
		}
	};
}
