import { describe, expect, it } from "vitest"
import { changedLayout, keptSearchEngine, type LayoutPrefs } from "./layout-prefs.ts"

const prefs: LayoutPrefs = {
	sidebarWidth: 260,
	sidebarVisible: true,
	sidebarSide: "Left",
	sidebarAutoHide: false,
	sidebarDelay: 150,
	addressBar: "Sidebar",
	windowOpacity: 1,
	confirmQuit: true,
	searchEngine: { _tag: "Custom", template: "https://search.example/?q=%s" },
	windowButtonsShown: true,
	appIcon: "Default",
}

describe("changedLayout", () => {
	it("applies a patch that changes something", () => {
		expect(changedLayout(prefs, { confirmQuit: false })).toEqual({ ...prefs, confirmQuit: false })
	})

	it("gives nothing for a patch that changes nothing", () => {
		expect(changedLayout(prefs, {})).toBeUndefined()
		expect(
			changedLayout(prefs, {
				sidebarVisible: true,
				sidebarSide: "Left",
				sidebarAutoHide: false,
				sidebarDelay: 150,
				appIcon: "Default",
			}),
		).toBeUndefined()
	})

	it("compares search engines by where they search, not by identity", () => {
		const same = { _tag: "Custom", template: "https://search.example/?q=%s" } as const
		expect(changedLayout(prefs, { searchEngine: same })).toBeUndefined()
		expect(changedLayout(prefs, { searchEngine: { _tag: "Kagi" } })?.searchEngine).toEqual({
			_tag: "Kagi",
		})
		const elsewhere = { _tag: "Custom", template: "https://other.example/?q=%s" } as const
		expect(changedLayout(prefs, { searchEngine: elsewhere })?.searchEngine).toEqual(elsewhere)
	})

	it("tells a custom search engine from a preset", () => {
		const google = changedLayout(
			{ ...prefs, searchEngine: { _tag: "Google" } },
			{ searchEngine: prefs.searchEngine },
		)
		expect(google?.searchEngine).toEqual(prefs.searchEngine)
	})
})

describe("keptSearchEngine", () => {
	it("keeps a preset as it is", () => {
		expect(keptSearchEngine({ _tag: "Bing" })).toEqual({ _tag: "Bing" })
	})

	it("trims a custom template", () => {
		expect(keptSearchEngine({ _tag: "Custom", template: "  https://s.example/?q=%s " })).toEqual({
			_tag: "Custom",
			template: "https://s.example/?q=%s",
		})
	})

	it("refuses a custom template that cannot search", () => {
		expect(keptSearchEngine({ _tag: "Custom", template: "https://s.example/" })).toBeUndefined()
	})
})
