// Screen 2: departure board for one stop. Countdown ticks locally; data refreshes on a timer.
import { header, centered, HEADER_SUB_H } from "../lib/ui";
import { STATUS, STATUS_TEXT } from "../lib/protocol";
import { nowSec, clock, countdown, delayText, fit } from "../lib/format";

const TOP = HEADER_SUB_H, ROW = 36, BADGE_W = 46, RIGHT_W = 50;

export default function boardScreen(app, stopIdx) {
	let sel = 0, scroll = 0, refreshTimer, tickTimer;
	// Selection follows the departure (not the row number), since a departed row can appear above.
	let selKey = null, userMoved = false;	// until the user moves, always highlight the next departure
	const keyOf = (d) => d.tripId || d.line + "|" + d.sched;
	const visible = Math.floor((app.ui.H - TOP) / ROW);
	const board = () => app.state.boards[stopIdx];

	function clamp(n) {
		sel = Math.max(0, Math.min(sel, n - 1));
		if (sel < scroll) scroll = sel;
		if (sel >= scroll + visible) scroll = Math.max(0, sel - visible + 1);
	}

	function statusLine(b, now) {
		const { colors } = app.ui;
		if (!b) return [app.link.connected ? "Loading..." : "Phone not connected", colors.stale];
		const updated = b.fetchedAt ? clock(b.fetchedAt) : "--:--";
		if (!app.link.connected) return ["No phone - data from " + updated, colors.stale];
		if (app.state.demo) return ["DEMO DATA - add API key on phone", colors.demo];
		if (b.status !== STATUS.OK) return [(STATUS_TEXT[b.status] ?? "Error") + (b.fetchedAt ? " - " + updated : ""), colors.stale];
		const stale = now - b.fetchedAt > Math.max(60, 2 * app.state.refreshSec) || !app.link.connected;
		if (stale) return ["Stale - updated " + updated, colors.stale];
		return ["Updated " + updated, colors.line];
	}

	// The last departure: greyed badge and text, "3 min ago" on the right.
	function drawDeparted(d, y, selected, now) {
		const { render, W, fonts, colors } = app.ui;
		if (selected) render.fillRectangle(colors.select, 0, y, W, ROW);
		render.fillRectangle(colors.muted, 4, y + 4, BADGE_W, ROW - 8);
		let lf = fonts.row;
		if (render.getTextWidth(d.line, lf) > BADGE_W - 4) lf = fonts.smallBold;
		const lt = fit(render, d.line, lf, BADGE_W - 4);
		render.drawText(lt, lf, colors.badgeFg, 4 + ((BADGE_W - render.getTextWidth(lt, lf)) >> 1), y + 4 + ((ROW - 8 - lf.height) >> 1));
		const x = BADGE_W + 10, maxW = W - x - RIGHT_W;
		render.drawText(fit(render, d.dest.replace(/ via .*$/i, ""), fonts.row, maxW), fonts.row, colors.muted, x, y - 1);
		render.drawText(fit(render, "Departed " + clock(d.pred) + (d.arr ? "  Arr " + clock(d.arr) : ""), fonts.smallBold, maxW), fonts.smallBold, colors.muted, x, y + 18);
		const min = Math.round((now - d.pred) / 60);
		const big = min < 1 ? "Left" : String(min), small = min < 1 ? "just now" : "min ago";
		const bw = render.getTextWidth(big, fonts.title), sw = render.getTextWidth(small, fonts.small);
		render.drawText(big, fonts.title, colors.muted, W - 4 - bw, y - 4);
		render.drawText(small, fonts.small, colors.muted, W - 4 - sw, y + 19);
		render.fillRectangle(colors.muted, 0, y + ROW - 2, W, 2);	// heavier divider: past above, upcoming below
	}

	function drawRow(d, y, selected, now) {
		const { render, W, fonts, colors } = app.ui;
		const { showDelay, showPlatform } = app.state;
		if (d.departed) return drawDeparted(d, y, selected, now);
		if (selected) render.fillRectangle(colors.select, 0, y, W, ROW);

		// Line badge
		render.fillRectangle(d.mode === "T" ? colors.badgeTrain : colors.badge, 4, y + 4, BADGE_W, ROW - 8);
		let lf = fonts.row;
		if (render.getTextWidth(d.line, lf) > BADGE_W - 4) lf = fonts.smallBold;
		const lt = fit(render, d.line, lf, BADGE_W - 4);
		render.drawText(lt, lf, colors.badgeFg, 4 + ((BADGE_W - render.getTextWidth(lt, lf)) >> 1), y + 4 + ((ROW - 8 - lf.height) >> 1));

		// Destination
		const x = BADGE_W + 10, maxW = W - x - RIGHT_W;
		const dest = fit(render, d.dest.replace(/ via .*$/i, ""), fonts.row, maxW);	// full text in details
		render.drawText(dest, fonts.row, d.cancelled ? colors.muted : colors.fg, x, y - 1);
		if (d.cancelled) render.fillRectangle(colors.cancel, x, y + 11, render.getTextWidth(dest, fonts.row), 2);

		// Status line: never colour-only. Cancelled / +delay / ~ scheduled, plus platform.
		let status = "", sc = colors.muted;
		if (d.arr && !d.cancelled) { status = "Arr " + clock(d.arr); sc = colors.fg; }	// trip boards: arrival at the destination
		if (d.cancelled) { status = "Cancelled"; sc = colors.cancel; }
		else if (!d.rt) status += d.arr ? " ~ sched" : "~ scheduled";
		else if (showDelay && Math.abs(d.delay) >= 60) {
			status += (status ? " " : "") + delayText(d.delay);
			if (!d.arr) sc = d.delay > 0 ? colors.late : colors.ok;
		}
		if (showPlatform && d.platform) status += (status ? "  " : "") + "Pl " + d.platform;
		if (status) render.drawText(fit(render, status, fonts.smallBold, maxW), fonts.smallBold, sc, x, y + 18);

		// Countdown
		const c = countdown(d.pred, now);
		const prefix = !d.rt && !d.cancelled && c.small ? "~" : "";
		const big = prefix + c.big;
		const bc = d.cancelled ? colors.muted : colors.fg;
		const bw = render.getTextWidth(big, fonts.title);
		render.drawText(big, fonts.title, bc, W - 4 - bw, c.small ? y - 4 : y + 4);
		if (c.small) {
			const sw = render.getTextWidth(c.small, fonts.small);
			render.drawText(c.small, fonts.small, colors.muted, W - 4 - sw, y + 19);
		}
		if (d.cancelled) render.fillRectangle(colors.cancel, W - 4 - bw, c.small ? y + 10 : y + 18, bw, 2);
		render.fillRectangle(colors.line, 0, y + ROW - 1, W, 1);
	}

	function refresh() { app.requestBoard(stopIdx); }

	return {
		name: "board",
		onEnter() {
			refresh();
			refreshTimer = setInterval(refresh, Math.max(15, app.state.refreshSec) * 1000);
			tickTimer = setInterval(() => app.redraw(), 10000);
		},
		onExit() {
			clearInterval(refreshTimer);
			clearInterval(tickTimer);
		},
		onReconnect: refresh,
		draw() {
			const { ui } = app;
			const { render, W, H, colors } = ui;
			const b = board(), now = nowSec();
			render.fillRectangle(colors.bg, 0, 0, W, H);
			const [sub, subBg] = statusLine(b, now);
			header(ui, b?.stopName || app.state.stops[stopIdx] || "", sub, subBg);
			const rows = b ? b.rows.filter(d => d.departed || d.pred > now - 60) : [];
			if (!b) { centered(ui, ["Fetching departures..."], 100); return; }
			if (!rows.length) {
				centered(ui, b.status === STATUS.OK ? ["No departures in", "the next 60 min"] : ["No cached departures"], 90);
				return;
			}
			// Keep the selected departure; initially (or if it's gone) select the next one, not the departed.
			let i = userMoved && selKey ? rows.findIndex(d => keyOf(d) === selKey) : -1;
			if (i < 0) i = Math.max(0, rows.findIndex(d => !d.departed));
			sel = i;
			clamp(rows.length);
			selKey = keyOf(rows[sel]);
			for (let i = 0; i < visible && scroll + i < rows.length; i++)
				drawRow(rows[scroll + i], TOP + i * ROW, scroll + i === sel, now);
			if (scroll + visible < rows.length)
				render.fillRectangle(colors.muted, W - 3, H - 6, 3, 6);	// more below
			this.rows = rows;
		},
		onButton(type, recognizer) {
			const n = this.rows?.length ?? 0;
			if (type === "up" && n) { userMoved = true; sel = Math.max(0, sel - 1); selKey = keyOf(this.rows[sel]); app.redraw(); }
			else if (type === "down" && n) { userMoved = true; sel = Math.min(n - 1, sel + 1); selKey = keyOf(this.rows[sel]); app.redraw(); }
			else if (type === "select") {
				if (recognizer === "long") { refresh(); app.vibe?.(); }
				else if (n) app.openDetails(stopIdx, this.rows[sel]);
			}
			else if (type === "back") app.pop();
		},
		onTap(x, y) {
			if (y < TOP) { refresh(); return; }
			const idx = scroll + Math.floor((y - TOP) / ROW);
			if (this.rows && idx < this.rows.length) {
				if (idx === sel) app.openDetails(stopIdx, this.rows[idx]);
				else { userMoved = true; sel = idx; selKey = keyOf(this.rows[idx]); app.redraw(); }
			}
		}
	};
}
