import { describe, expect, it } from "vitest"
import { ThemeColor } from "@bark/protocol"
import { Schema } from "effect"
import { addressAnchor, addressPath, barStyle, isLight } from "./top-bar.ts"

const color = Schema.decodeSync(ThemeColor)

describe("isLight", () => {
	it("reads white and pale colours as light, black and deep ones as dark", () => {
		expect(isLight(color("#ffffff"))).toBe(true)
		expect(isLight(color("#f6f8fa"))).toBe(true)
		expect(isLight(color("#000000"))).toBe(false)
		expect(isLight(color("#18181b"))).toBe(false)
	})
})

describe("barStyle", () => {
	it("draws the bar in the page's colour, with ink that reads on it", () => {
		expect(barStyle(color("#18181b"))).toMatchObject({
			"--bar": "#18181b",
			"--bar-text": "rgb(255 255 255 / 88%)",
			"--bar-scheme": "dark",
		})
		expect(barStyle(color("#ffffff"))).toMatchObject({
			"--bar-text": "rgb(0 0 0 / 88%)",
			"--bar-scheme": "light",
		})
	})

	it("uses opaque ink and a matching focus ring near the black/white crossover", () => {
		expect(barStyle(color("#757575"))).toMatchObject({
			"--bar-muted": "rgb(255 255 255)",
			"--focus": "var(--bar-text)",
			"--accent": "var(--bar-text)",
		})
		expect(barStyle(color("#777777"))["--bar-text"]).toBe("rgb(0 0 0)")
	})

	it("leaves the stylesheet's colours for a page with none known", () => {
		expect(barStyle(null)).toEqual({})
	})
})

describe("addressPath", () => {
	it("is the URL after its host", () => {
		expect(addressPath("https://github.com/login?client_id=e1b#top")).toBe("/login?client_id=e1b#top")
	})

	it("is nothing for a front page, and for an address that is not a web page's", () => {
		expect(addressPath("https://github.com/")).toBe("")
		expect(addressPath("about:blank")).toBe("")
		expect(addressPath("not a url")).toBe("")
	})
})

describe("addressAnchor", () => {
	const layout = {
		addressBar: "TopBar",
		sidebarVisible: true,
		sidebarSide: "Left",
		sidebarFloating: false,
		sidebarWidth: 260,
		windowButtons: "System",
		windowOpacity: 1,
		windowTranslucency: "Live",
		confirmQuit: true,
		searchEngine: { _tag: "Google" },
		appIcon: "Default",
	} as const

	it("hangs from the top bar's address, after the sidebar and the four buttons", () => {
		expect(addressAnchor(layout)).toEqual({ x: 260 + 4 + 126 + 32, bottom: 39, detached: false })
	})

	it("anchors on the right when the sidebar is docked or floating, with the top bar starting at the left inset", () => {
		const right = { ...layout, sidebarSide: "Right" } as const
		expect(addressAnchor(right, 1000).x).toBe(8 + 4 + 126 + 32)
		const bar = { ...right, addressBar: "Sidebar" } as const
		expect(addressAnchor(bar, 1000).x).toBe(780)
		expect(addressAnchor({ ...bar, sidebarVisible: false, sidebarFloating: true }, 1000)).toEqual(
			addressAnchor(bar, 1000),
		)
	})
	it("stands in past the traffic lights with the sidebar hidden", () => {
		expect(addressAnchor({ ...layout, sidebarVisible: false }).x).toBe(8 + 68 + 126 + 32)
	})

	it("stands in past the window's own buttons off macOS with the sidebar hidden", () => {
		expect(addressAnchor({ ...layout, sidebarVisible: false, windowButtons: "Windows" }).x).toBe(
			8 + 4 + 90 + 126 + 32,
		)
		expect(addressAnchor({ ...layout, sidebarVisible: false, windowButtons: "FullScreen" }).x).toBe(
			8 + 4 + 126 + 32,
		)
	})

	it("leads with the four buttons when the window's own are hidden", () => {
		expect(addressAnchor({ ...layout, sidebarVisible: false, windowButtons: "Hidden" }).x).toBe(
			8 + 4 + 126 + 32,
		)
		expect(addressAnchor({ ...layout, windowButtons: "Hidden" })).toEqual(addressAnchor(layout))
	})

	it("hangs from the sidebar's address there, and sits detached with the sidebar hidden", () => {
		expect(addressAnchor({ ...layout, addressBar: "Sidebar" })).toEqual({
			x: 40,
			bottom: 82,
			detached: false,
		})
		expect(addressAnchor({ ...layout, addressBar: "Sidebar", sidebarVisible: false }).detached).toBe(true)
	})

	it("keeps the unified bar's address centred with the window's buttons hidden", () => {
		expect(addressAnchor({ ...layout, addressBar: "Unified", windowButtons: "Hidden" }, 1000)).toEqual(
			addressAnchor({ ...layout, addressBar: "Unified", windowButtons: "Windows" }, 1000),
		)
	})

	it("hangs from the centre of the unified top bar whether the sidebar shows or not", () => {
		expect(addressAnchor({ ...layout, addressBar: "Unified", windowButtons: "Windows" }, 1000)).toEqual({
			x: 500,
			bottom: 35,
			detached: false,
		})
		expect(
			addressAnchor(
				{ ...layout, addressBar: "Unified", sidebarVisible: false, windowButtons: "Windows" },
				1000,
			),
		).toEqual({
			x: 500,
			bottom: 35,
			detached: false,
		})
	})
})
