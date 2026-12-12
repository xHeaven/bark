import {
	CONTENT_INSET,
	PEEK_HEADER_HEIGHT,
	paneSpans,
	pageTopOf,
	SPLIT_GAP,
	type SidebarSide,
	type WindowButtons,
} from "@bark/protocol"
import type { LayoutPrefs } from "./layout-prefs.ts"

/**
 * Who draws the window's buttons (`BrowserState.windowButtons`). Where the UI draws its own (`drawn`: off
 * macOS) the user can hide them; macOS's traffic lights stay, and the sidebar stands in for them only in
 * full screen, where macOS hides them.
 */
export const windowButtonsOf = (window: {
	readonly drawn: boolean
	readonly shown: boolean
	readonly fullScreen: boolean
}): WindowButtons => {
	if (window.drawn) return window.shown ? "Windows" : "Hidden"
	return window.fullScreen ? "FullScreen" : "System"
}

export interface Bounds {
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
}

/**
 * Where the active tab sits in the window. The space on the configured side is the
 * sidebar's width when it shows, the inset when it is hidden, and in between while it animates. Its top
 * is at `top`, under the top bar when there is one (`pageTopOf`).
 */
export const tabBounds = (
	width: number,
	height: number,
	space: number,
	top: number,
	side: SidebarSide,
): Bounds => {
	const inset = Math.round(space)
	return {
		x: side === "Left" ? inset : CONTENT_INSET,
		y: top,
		width: Math.max(0, width - inset - CONTENT_INSET),
		height: Math.max(0, height - top - CONTENT_INSET),
	}
}

/** At rest only the window inset takes the pointer. Revealing the panel never changes tabBounds. */
export const floatingBounds = (
	width: number,
	height: number,
	layout: Pick<LayoutPrefs, "sidebarSide" | "sidebarWidth" | "addressBar">,
	exposed: number,
): Bounds => {
	// Leave navigation and the window controls reachable when they live above the page.
	const y = layout.addressBar === "Sidebar" ? 0 : pageTopOf(layout.addressBar)
	return {
		x:
			layout.sidebarSide === "Left"
				? Math.round(exposed) - layout.sidebarWidth
				: width - Math.round(exposed),
		y,
		width: layout.sidebarWidth,
		height: Math.max(0, height - y),
	}
}

/** The find bar's size in CSS pixels, as `.find-bar` in the UI's `styles.css` draws it. */
const FIND_BAR_WIDTH = 340
const FIND_BAR_HEIGHT = 44
/** The clear room around the bar in its view, for its shadow: `.find-bar`'s `inset`. */
const FIND_SHADOW_ROOM = 16
/** How far the bar sits in from the tab's top and right edges. */
const FIND_BAR_INSET = 12

/**
 * Where the overlay's view goes while it shows the find bar: just around the bar, at the top right of the
 * tab at `tab`, so the rest of the page keeps the pointer. Its shadow room hangs over the tab's edge, onto the
 * UI's view, where the view is transparent. In a tab too narrow for it the bar keeps its size
 * and lines up with the tab's left edge.
 */
export const findBounds = (tab: Bounds): Bounds => {
	const width = FIND_BAR_WIDTH + FIND_SHADOW_ROOM * 2
	const right = tab.x + tab.width - FIND_BAR_INSET + FIND_SHADOW_ROOM
	return {
		x: Math.round(Math.max(tab.x - FIND_SHADOW_ROOM, right - width)),
		y: Math.round(tab.y + FIND_BAR_INSET - FIND_SHADOW_ROOM),
		width,
		height: FIND_BAR_HEIGHT + FIND_SHADOW_ROOM * 2,
	}
}

/** A toast's size in CSS pixels, as `.toast` in the UI's `styles.css` draws it at its widest. */
const TOAST_WIDTH = 280
const TOAST_HEIGHT = 40
/** The clear room around the toast in its view, for its shadow and its rise. */
const TOAST_SHADOW_ROOM = 16
/** How far the toast sits up from the tab's bottom edge. */
const TOAST_INSET = 16

/**
 * Where the overlay's view goes while it shows a toast: just around it, centred at the bottom of the tab
 * at `tab`, so the rest of the page keeps the pointer.
 */
export const toastBounds = (tab: Bounds): Bounds => {
	const width = TOAST_WIDTH + TOAST_SHADOW_ROOM * 2
	const height = TOAST_HEIGHT + TOAST_SHADOW_ROOM * 2
	return {
		x: Math.round(tab.x + (tab.width - width) / 2),
		y: Math.round(tab.y + tab.height - TOAST_INSET - TOAST_HEIGHT - TOAST_SHADOW_ROOM),
		width,
		height,
	}
}

/** The zoom readout's size in CSS pixels, as `.toast.zoom` in the UI's `styles.css` draws it at its widest. */
const ZOOM_TOAST_WIDTH = 120
const ZOOM_TOAST_HEIGHT = 32
/** How far the zoom readout stands in from the tab's top right corner. */
const ZOOM_TOAST_INSET = 12

/**
 * Where the overlay's view goes while it shows the zoom readout: just around it, at the top right of the
 * tab at `tab`, as Arc's sits, so the rest of the page keeps the pointer.
 */
export const zoomToastBounds = (tab: Bounds): Bounds => {
	const width = ZOOM_TOAST_WIDTH + TOAST_SHADOW_ROOM * 2
	const right = tab.x + tab.width - ZOOM_TOAST_INSET + TOAST_SHADOW_ROOM
	return {
		x: Math.round(Math.max(tab.x - TOAST_SHADOW_ROOM, right - width)),
		y: Math.round(tab.y + ZOOM_TOAST_INSET - TOAST_SHADOW_ROOM),
		width,
		height: ZOOM_TOAST_HEIGHT + TOAST_SHADOW_ROOM * 2,
	}
}

/** How far Peek's card stands in from the tab it floats over, at most, on each side. */
const PEEK_MARGIN = 48
/** Peek's card is never wider than this: past it, a page reads better as a tab. */
const PEEK_MAX_WIDTH = 1180

/**
 * Where Peek floats over the tab at `tab`: its card, centred over the tab and stood in from its edges,
 * and the page inside it, under the card's header.
 */
export const peekBounds = (tab: Bounds): { readonly card: Bounds; readonly page: Bounds } => {
	const margin = Math.min(PEEK_MARGIN, Math.round(tab.width * 0.06))
	const width = Math.max(0, Math.min(PEEK_MAX_WIDTH, tab.width - margin * 2))
	const card = {
		x: tab.x + Math.round((tab.width - width) / 2),
		y: tab.y + Math.round(margin / 2),
		width,
		height: Math.max(0, tab.height - margin),
	}
	return {
		card,
		page: {
			x: card.x,
			y: card.y + PEEK_HEADER_HEIGHT,
			width: card.width,
			height: Math.max(0, card.height - PEEK_HEADER_HEIGHT),
		},
	}
}

/** Where a Little Arc's page sits in its window: under the toolbar, inset from the other edges. */
export const littleArcPageBounds = (width: number, height: number, toolbar: number): Bounds => ({
	x: CONTENT_INSET,
	y: toolbar,
	width: Math.max(0, width - CONTENT_INSET * 2),
	height: Math.max(0, height - toolbar - CONTENT_INSET),
})

const lerp = (from: number, to: number, t: number) => Math.round(from + (to - from) * t)

const lerpBounds = (from: Bounds, to: Bounds, t: number): Bounds => ({
	x: lerp(from.x, to.x, t),
	y: lerp(from.y, to.y, t),
	width: lerp(from.width, to.width, t),
	height: lerp(from.height, to.height, t),
})

/**
 * A Little Arc part way (`t`, eased, from 0 to 1) through growing into the main window, as Arc's does on
 * Open in Bark: its content on screen goes from `from` to the main window's, `to`, and its page from its
 * place under the toolbar to the active tab's place there (room for the sidebar on `side`, top at `top`). At 1 the page is the
 * size and in the place it has as a tab, so moving it into the main window needs no new layout.
 */
export const littleArcGrowth = (
	from: Bounds,
	to: Bounds,
	toolbar: number,
	space: number,
	top: number,
	side: SidebarSide,
	t: number,
): { readonly window: Bounds; readonly page: Bounds } => ({
	window: lerpBounds(from, to, t),
	page: lerpBounds(
		littleArcPageBounds(from.width, from.height, toolbar),
		tabBounds(to.width, to.height, space, top, side),
		t,
	),
})

/**
 * Where each pane of a split sits in the page's `area`, left to right, by its share of the width: the
 * same boxes the UI draws the dividers and the focused pane's ring between (`.split-panes`).
 */
export const splitBounds = (area: Bounds, sizes: ReadonlyArray<number>): Array<Bounds> =>
	paneSpans(area.x, area.width, sizes, SPLIT_GAP).map(({ x, width }) => ({
		x,
		y: area.y,
		width,
		height: area.height,
	}))

/**
 * CSS's `cubic-bezier(x1, y1, x2, y2)` as a function of time in [0, 1], so the shell can move the tab on
 * the same curve as the sidebar's CSS transition. Solves for the curve's parameter by Newton's method,
 * with bisection when the slope is too flat.
 */
export const cubicBezier = (x1: number, y1: number, x2: number, y2: number) => {
	const at = (a: number, b: number, t: number) =>
		3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3
	const slope = (a: number, b: number, t: number) =>
		3 * a * (1 - t) ** 2 + 6 * (b - a) * t * (1 - t) + 3 * (1 - b) * t ** 2
	return (time: number): number => {
		if (time <= 0) return 0
		if (time >= 1) return 1
		let t = time
		for (let i = 0; i < 8; i++) {
			const error = at(x1, x2, t) - time
			if (Math.abs(error) < 1e-6) return at(y1, y2, t)
			const d = slope(x1, x2, t)
			if (Math.abs(d) < 1e-6) break
			t -= error / d
		}
		let low = 0
		let high = 1
		t = time
		for (let i = 0; i < 30; i++) {
			const x = at(x1, x2, t)
			if (Math.abs(x - time) < 1e-6) break
			if (x < time) low = t
			else high = t
			t = (low + high) / 2
		}
		return at(y1, y2, t)
	}
}

/** The sidebar's show and hide curve: quick out of the gate, settling gently, as macOS moves panels. */
export const sidebarEasing = cubicBezier(0.32, 0.72, 0, 1)
