// Screen 1: favourite stops list.
import { header, centered, HEADER_SUB_H } from "../lib/ui";
import { STATUS_TEXT } from "../lib/protocol";
import { fit, nowSec, clock } from "../lib/format";

const TOP = HEADER_SUB_H, ROW = 54, CHIP_H = 18, SUMMARY_MS = 60000;

// "3 min ago" / "in 2 min" style labels; compact variants when the row gets too wide.
function label(d, now, past, compact) {
	const min = Math.round((past ? now - d.pred : d.pred - now) / 60);
	const tilde = !past && !d.rt ? "~" : "";
	if (past) return min < 1 ? (compact ? "0m" : "just left") : compact ? "-" + min + "m" : min + "m ago";
	if (min < 1) return "now";
	if (min >= 60) return tilde + clock(d.pred);
	return tilde + min + (compact ? "m" : " min");
}

export default function stopsScreen(app) {
	let sel = 0, scroll = 0, asked = 0, summaryTimer, tickTimer;
	const visible = Math.floor((app.ui.H - TOP) / ROW);

	function clamp() {
		const n = app.state.stops.length;
		sel = Math.max(0, Math.min(sel, n - 1));
		if (sel < scroll) scroll = sel;
		if (sel >= scroll + visible) scroll = sel - visible + 1;
	}

	// One stop's preview line: [8] 3m ago | [5] 2 min  [8] 7 min. Past chip greyed.
	function drawSummary(sum, x0, y, now) {
		const { render, W, fonts, colors } = app.ui;
		const fb = fonts.smallBold;
		if (!sum) { render.drawText("...", fb, colors.muted, x0, y); return; }
		const chips = [];
		if (sum.last) chips.push({ d: sum.last, past: true });
		for (const d of sum.next) chips.push({ d, past: false });
		if (!chips.length) { render.drawText("No departures within 60 min", fonts.small, colors.muted, x0, y); return; }
		const measure = (compact, n) => chips.slice(0, n).reduce((w, c) =>
			w + render.getTextWidth(c.d.line, fb) + 8 + 3 + render.getTextWidth(label(c.d, now, c.past, compact), fb) + 8, 0);
		const maxW = W - x0 - 4;
		let compact = false, n = chips.length;
		if (measure(false, n) > maxW) compact = true;
		while (n > 1 && measure(compact, n) > maxW) n--;
		let x = x0;
		chips.slice(0, n).forEach((c, i) => {
			const lw = render.getTextWidth(c.d.line, fb) + 8;
			const bg = c.past ? colors.muted : c.d.mode === "T" ? colors.badgeTrain : colors.badge;
			render.fillRectangle(bg, x, y, lw, CHIP_H);
			render.drawText(c.d.line, fb, colors.badgeFg, x + 4, y + 1);
			x += lw + 3;
			const t = label(c.d, now, c.past, compact);
			render.drawText(t, fb, c.past ? colors.muted : colors.fg, x, y + 1);
			x += render.getTextWidth(t, fb) + 8;
			if (c.past && i < n - 1) {	// divider between "last" and "next"
				render.fillRectangle(colors.muted, x - 5, y + 2, 1, CHIP_H - 4);
				x += 2;
			}
		});
	}

	// The phone sends previews for 8 rows from the first one shown; scrolling to rows without one
	// asks again right away (once per scroll position) instead of waiting for the next minute.
	function request() { app.requestSummary(asked = scroll); }
	function move(d) {
		const n = app.state.stops.length, sum = app.state.summary;
		if (!n) return;
		sel = (sel + d + n) % n;
		clamp();
		if (scroll !== asked && !(sum[scroll] && sum[Math.min(scroll + visible, n) - 1])) request();
		app.redraw();
	}

	return {
		name: "stops",
		onEnter() {
			request();
			summaryTimer = setInterval(request, SUMMARY_MS);
			tickTimer = setInterval(() => app.redraw(), 10000);
		},
		onExit() {
			clearInterval(summaryTimer);
			clearInterval(tickTimer);
		},
		onReconnect: request,
		draw() {
			const { ui, state } = app;
			const { render, W, fonts, colors } = ui;
			render.fillRectangle(colors.bg, 0, 0, W, ui.H);
			let sub = "Select a stop", subBg;
			if (state.demo) { sub = "DEMO DATA - add API key on phone"; subBg = colors.demo; }
			else if (state.error) { sub = STATUS_TEXT[state.error] ?? "Error"; subBg = colors.stale; }
			else if (!app.link.connected) { sub = "Phone not connected"; subBg = colors.stale; }
			header(ui, state.trips ? "Trips" : "Stops", sub, subBg);
			if (!state.stops.length) {
				centered(ui, state.stopsLoaded ? ["No stops configured.", "Open app settings", "on your phone."] : ["Loading..."], 90);
				return;
			}
			clamp();
			for (let i = 0; i < visible && scroll + i < state.stops.length; i++) {
				const idx = scroll + i, y = TOP + i * ROW;
				if (idx === sel) render.fillRectangle(colors.select, 0, y, W, ROW);
				render.drawText(fit(render, state.stops[idx], fonts.title, W - 24), fonts.title, colors.fg, 8, y);
				render.drawText(">", fonts.title, colors.muted, W - 16, y);
				drawSummary(state.summary[idx], 8, y + 30, nowSec());
				render.fillRectangle(colors.line, 0, y + ROW - 1, W, 1);
			}
		},
		onButton(type, recognizer) {
			const n = app.state.stops.length;
			if (type === "up") move(-1);
			else if (type === "down") move(1);
			else if (type === "select" && n) {
				if (recognizer === "long") app.refreshStops();
				else app.openBoard(sel);
			}
			else if (type === "back") app.pop();
		},
		onTap(x, y) {
			if (y < TOP) return;
			const idx = scroll + Math.floor((y - TOP) / ROW);
			if (idx < app.state.stops.length) { sel = idx; app.openBoard(idx); }
		}
	};
}
