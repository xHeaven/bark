import { describe, expect, it } from "vitest"
import { PEEK_HEADER_HEIGHT } from "@bark/protocol"
import {
	cubicBezier,
	findBounds,
	floatingBounds,
	littleArcGrowth,
	littleArcPageBounds,
	peekBounds,
	splitBounds,
	tabBounds,
	toastBounds,
	zoomToastBounds,
	windowButtonsOf,
} from "./layout.ts"

describe("windowButtonsOf", () => {
	it("draws the window's buttons off macOS, or none when the user hid them", () => {
		expect(windowButtonsOf({ drawn: true, shown: true, fullScreen: false })).toBe("Windows")
		expect(windowButtonsOf({ drawn: true, shown: false, fullScreen: false })).toBe("Hidden")
		expect(windowButtonsOf({ drawn: true, shown: false, fullScreen: true })).toBe("Hidden")
	})

	it("keeps macOS's traffic lights whatever was chosen, and stands in for them in full screen", () => {
		expect(windowButtonsOf({ drawn: false, shown: false, fullScreen: false })).toBe("System")
		expect(windowButtonsOf({ drawn: false, shown: true, fullScreen: true })).toBe("FullScreen")
	})
})

describe("cubicBezier", () => {
	it("is the identity for the linear curve", () => {
		const linear = cubicBezier(0, 0, 1, 1)
		for (const time of [0.1, 0.25, 0.5, 0.9]) expect(linear(time)).toBeCloseTo(time, 4)
	})

	it("matches CSS ease at its midpoint and pins the ends", () => {
		const ease = cubicBezier(0.25, 0.1, 0.25, 1)
		expect(ease(0.5)).toBeCloseTo(0.8024, 3)
		expect(ease(0)).toBe(0)
		expect(ease(1)).toBe(1)
	})
})

describe("tabBounds", () => {
	it("fills the window right of the left edge, inset on the other sides, and under the top bar", () => {
		expect(tabBounds(1000, 600, 260, 42, "Left")).toEqual({ x: 260, y: 42, width: 732, height: 550 })
	})

	it("reserves the right edge when docked and leaves the same page on either side when hidden", () => {
		expect(tabBounds(1000, 600, 260, 42, "Right")).toEqual({ x: 8, y: 42, width: 732, height: 550 })
		expect(tabBounds(1000, 600, 8, 42, "Right")).toEqual(tabBounds(1000, 600, 8, 42, "Left"))
	})
	it("starts at the inset with no top bar", () => {
		expect(tabBounds(1000, 600, 260, 8, "Left")).toEqual({ x: 260, y: 8, width: 732, height: 584 })
	})
})

describe("floatingBounds", () => {
	const left = { sidebarSide: "Left", sidebarWidth: 260, addressBar: "Sidebar" } as const
	const right = { ...left, sidebarSide: "Right" } as const
	it("leaves a separate toolbar reachable", () => {
		expect(floatingBounds(1000, 600, { ...right, addressBar: "Unified" }, 260)).toEqual({
			x: 740,
			y: 42,
			width: 260,
			height: 558,
		})
	})
	it("exposes only the inset at rest and slides in from the configured edge", () => {
		expect(floatingBounds(1000, 600, left, 8)).toEqual({ x: -252, y: 0, width: 260, height: 600 })
		expect(floatingBounds(1000, 600, right, 8).x).toBe(992)
		expect(floatingBounds(1000, 600, left, 260).x).toBe(0)
		expect(floatingBounds(1000, 600, right, 260).x).toBe(740)
	})
})
describe("findBounds", () => {
	it("hangs the bar 12px in from the tab's top right, with room for its shadow around it", () => {
		const tab = { x: 260, y: 8, width: 732, height: 584 }
		const bounds = findBounds(tab)
		// The bar is the view less 16px on every side.
		expect(bounds.x + 16 + 340).toBe(tab.x + tab.width - 12)
		expect(bounds.y + 16).toBe(tab.y + 12)
		expect(bounds).toEqual({ x: 624, y: 4, width: 372, height: 76 })
	})

	it("lines the bar up with the left edge of a tab too narrow for it", () => {
		expect(findBounds({ x: 260, y: 8, width: 200, height: 584 }).x).toBe(244)
	})
})

describe("toastBounds", () => {
	it("centres the toast 16px up from the tab's bottom, with room for its shadow around it", () => {
		const tab = { x: 260, y: 8, width: 732, height: 584 }
		const bounds = toastBounds(tab)
		// The toast is the view less 16px on every side.
		expect(bounds.y + 16 + 40).toBe(tab.y + tab.height - 16)
		expect(bounds.x + bounds.width / 2).toBe(tab.x + tab.width / 2)
		expect(bounds).toEqual({ x: 470, y: 520, width: 312, height: 72 })
	})
})

describe("zoomToastBounds", () => {
	it("hangs the zoom readout 12px in from the tab's top right corner, with room for its shadow", () => {
		const tab = { x: 260, y: 8, width: 732, height: 584 }
		const bounds = zoomToastBounds(tab)
		// The readout is the view less 16px on every side.
		expect(bounds.x + bounds.width - 16).toBe(tab.x + tab.width - 12)
		expect(bounds.y + 16).toBe(tab.y + 12)
		expect(bounds).toEqual({ x: 844, y: 4, width: 152, height: 64 })
	})
})

describe("peekBounds", () => {
	it("centres the card over the tab, with the page under its header", () => {
		const { card, page } = peekBounds({ x: 260, y: 8, width: 1000, height: 800 })
		expect(card).toEqual({ x: 308, y: 32, width: 904, height: 752 })
		expect(page).toEqual({
			x: 308,
			y: 32 + PEEK_HEADER_HEIGHT,
			width: 904,
			height: 752 - PEEK_HEADER_HEIGHT,
		})
	})

	it("keeps a wide tab's card to a page's width", () => {
		const { card } = peekBounds({ x: 0, y: 0, width: 2400, height: 1200 })
		expect(card.width).toBe(1180)
		expect(card.x).toBe(610)
	})
})

describe("littleArcPageBounds", () => {
	it("puts the page under the toolbar, inset from the other edges", () => {
		expect(littleArcPageBounds(960, 700, 40)).toEqual({ x: 8, y: 40, width: 944, height: 652 })
	})
})

describe("littleArcGrowth", () => {
	const from = { x: 400, y: 200, width: 960, height: 700 }
	const to = { x: 0, y: 40, width: 1400, height: 900 }

	it("starts as the Little Arc is, its page under the toolbar", () => {
		expect(littleArcGrowth(from, to, 40, 260, 42, "Left", 0)).toEqual({
			window: from,
			page: littleArcPageBounds(960, 700, 40),
		})
	})

	it("ends over the main window, its page where the tab will be", () => {
		expect(littleArcGrowth(from, to, 40, 260, 42, "Left", 1)).toEqual({
			window: to,
			page: tabBounds(1400, 900, 260, 42, "Left"),
		})
	})

	it("is in whole points part way", () => {
		const { window, page } = littleArcGrowth(from, to, 40, 260, 42, "Left", 0.5)
		expect(window).toEqual({ x: 200, y: 120, width: 1180, height: 800 })
		expect(page).toEqual({ x: 134, y: 41, width: 1038, height: 751 })
	})
})

describe("splitBounds", () => {
	it("lays the panes side by side across the page, a gap between each", () => {
		const area = tabBounds(1000, 600, 260, 42, "Left")
		expect(splitBounds(area, [0.5, 0.5])).toEqual([
			{ x: 260, y: 42, width: 362, height: 550 },
			{ x: 630, y: 42, width: 362, height: 550 },
		])
	})
})
