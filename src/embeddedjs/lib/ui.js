import { clock, nowSec } from "./format";
// Shared drawing resources and primitives for the 200x228 Emery display.
import Poco from "commodetto/Poco";

export function createUI() {
	const render = new Poco(screen);
	const c = (r, g, b) => render.makeColor(r, g, b);
	return {
		render,
		W: render.width,
		H: render.height,
		fonts: {
			title: new render.Font("Gothic-Bold", 24),
			row: new render.Font("Gothic-Bold", 18),
			small: new render.Font("Gothic-Regular", 14),
			smallBold: new render.Font("Gothic-Bold", 14),
			big: new render.Font("Gothic-Bold", 28),
			body: new render.Font("Gothic-Regular", 18)
		},
		colors: {
			bg: c(255, 255, 255),
			fg: c(0, 0, 0),
			muted: c(85, 85, 85),
			header: c(0, 0, 85),
			headerFg: c(255, 255, 255),
			badge: c(0, 85, 170),
			badgeTrain: c(85, 0, 85),
			badgeFg: c(255, 255, 255),
			select: c(170, 255, 255),
			late: c(170, 85, 0),
			cancel: c(170, 0, 0),
			stale: c(255, 170, 0),
			ok: c(0, 85, 0),
			demo: c(255, 255, 85),
			vehicle: c(255, 85, 0),
			line: c(170, 170, 170)
		}
	};
}

// Header: clock strip (time centred, like the system status bar), title bar, optional status line.
// HEADER_H without a status line, HEADER_SUB_H with one (kept at 48 so lists keep their row count).
const CLOCK_H = 16, TITLE_H = 18, SUB_H = 14;
export const HEADER_H = CLOCK_H + TITLE_H, HEADER_SUB_H = HEADER_H + SUB_H;

// badge (optional): line label drawn as a white box before the title, e.g. "8" or "SE1".
export function header(ui, title, sub, subBg, badge) {
	const { render, W, fonts, colors } = ui;
	render.fillRectangle(colors.header, 0, 0, W, HEADER_H);
	const now = clock(nowSec());
	render.drawText(now, fonts.smallBold, colors.headerFg, (W - render.getTextWidth(now, fonts.smallBold)) >> 1, -1);
	let x = 6;
	if (badge) {
		const bw = render.getTextWidth(badge, fonts.row) + 8;
		render.fillRectangle(colors.headerFg, 3, CLOCK_H, bw, TITLE_H);
		render.drawText(badge, fonts.row, colors.header, 7, CLOCK_H - 4);
		x = bw + 8;
	}
	let t = title;
	if (render.getTextWidth(t, fonts.row) > W - x - 6) {
		while (t.length > 1 && render.getTextWidth(t + "..", fonts.row) > W - x - 6) t = t.slice(0, -1);
		t += "..";
	}
	render.drawText(t, fonts.row, colors.headerFg, x, CLOCK_H - 4);
	if (sub !== undefined) {
		render.fillRectangle(subBg ?? colors.line, 0, HEADER_H, W, SUB_H);
		render.drawText(sub, fonts.small, colors.fg, 6, HEADER_H - 3);
	}
}

export function centered(ui, lines, y) {
	const { render, W, fonts, colors } = ui;
	for (const line of lines) {
		const w = render.getTextWidth(line, fonts.body);
		render.drawText(line, fonts.body, colors.fg, Math.max(4, (W - w) >> 1), y);
		y += fonts.body.height + 2;
	}
}
