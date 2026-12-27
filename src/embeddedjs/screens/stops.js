// Screen 1: favourite stops list.
import { header, centered } from "../lib/ui";
import { STATUS_TEXT } from "../lib/protocol";
import { fit } from "../lib/format";

const TOP = 48, ROW = 36;

export default function stopsScreen(app) {
	let sel = 0, scroll = 0;
	const visible = Math.floor((app.ui.H - TOP) / ROW);

	function clamp() {
		const n = app.state.stops.length;
		sel = Math.max(0, Math.min(sel, n - 1));
		if (sel < scroll) scroll = sel;
		if (sel >= scroll + visible) scroll = sel - visible + 1;
	}

	return {
		name: "stops",
		draw() {
			const { ui, state } = app;
			const { render, W, fonts, colors } = ui;
			render.fillRectangle(colors.bg, 0, 0, W, ui.H);
			let sub = "Select a stop", subBg;
			if (state.demo) { sub = "DEMO DATA - add API key on phone"; subBg = colors.demo; }
			else if (state.error) { sub = STATUS_TEXT[state.error] ?? "Error"; subBg = colors.stale; }
			else if (!app.link.connected) { sub = "Phone not connected"; subBg = colors.stale; }
			header(ui, "Departures", sub, subBg);
			if (!state.stops.length) {
				centered(ui, state.stopsLoaded ? ["No stops configured.", "Open app settings", "on your phone."] : ["Loading..."], 90);
				return;
			}
			clamp();
			for (let i = 0; i < visible && scroll + i < state.stops.length; i++) {
				const idx = scroll + i, y = TOP + i * ROW;
				if (idx === sel) render.fillRectangle(colors.select, 0, y, W, ROW);
				render.drawText(fit(render, state.stops[idx], fonts.title, W - 24), fonts.title, colors.fg, 8, y + 3);
				render.drawText(">", fonts.title, colors.muted, W - 16, y + 3);
				render.fillRectangle(colors.line, 0, y + ROW - 1, W, 1);
			}
		},
		onButton(type, recognizer) {
			const n = app.state.stops.length;
			if (type === "up") { sel = (sel - 1 + n) % n; app.redraw(); }
			else if (type === "down") { sel = (sel + 1) % n; app.redraw(); }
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
