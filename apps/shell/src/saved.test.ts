import { LiveFolderId, MIN_WINDOW_OPACITY, SIDEBAR_WIDTH } from "@bark/protocol"
import { Option } from "effect"
import { describe, expect, it } from "vitest"
import {
	defaultAddressBar,
	savedAgent,
	savedClosedTabs,
	savedHistory,
	savedIntro,
	savedLayout,
	savedLiveFolders,
	savedPinnedExtensions,
	savedTabs,
	savedTelemetry,
} from "./saved.ts"

describe("savedLayout", () => {
	it("starts the address bar in the unified top bar on Windows and Linux, and in the sidebar on macOS", () => {
		expect(defaultAddressBar("darwin")).toBe("Sidebar")
		expect(defaultAddressBar("win32")).toBe("Unified")
		expect(defaultAddressBar("linux")).toBe("Unified")
	})

	it("reads a missing file, or one that is not a layout, as the sidebar showing at its default width with the address in its platform's place", () => {
		const first = {
			sidebarWidth: SIDEBAR_WIDTH,
			sidebarVisible: true,
			sidebarSide: "Left",
			sidebarAutoHide: false,
			sidebarDelay: 150,
			addressBar: defaultAddressBar(process.platform),
			windowOpacity: 1,
			confirmQuit: true,
			searchEngine: { _tag: "Google" },
			windowButtonsShown: true,
			appIcon: "Default",
		}
		expect(savedLayout.read(undefined)).toEqual(first)
		expect(savedLayout.read("{")).toEqual(first)
		expect(savedLayout.read('{"sidebarWidth":"wide"}')).toEqual(first)
	})

	it("reads back what it wrote", () => {
		const layout = {
			sidebarWidth: SIDEBAR_WIDTH + 20,
			sidebarVisible: false,
			sidebarSide: "Right",
			sidebarAutoHide: true,
			sidebarDelay: 0,
			addressBar: "Sidebar",
			windowOpacity: 0.7,
			confirmQuit: false,
			searchEngine: { _tag: "Custom", template: "https://example.com/?q=%s" },
			windowButtonsShown: false,
			appIcon: "GoldOnyx",
		} as const
		expect(savedLayout.read(savedLayout.write(layout))).toEqual(layout)
		const unified = { ...layout, addressBar: "Unified" } as const
		expect(savedLayout.read(savedLayout.write(unified))).toEqual(unified)
	})

	it("puts the address bar on top of the page for a layout saved before there was a choice", () => {
		expect(savedLayout.read('{"sidebarWidth":300,"sidebarVisible":true}').addressBar).toBe("TopBar")
	})

	it("keeps an older layout and only reveals on hover when opted in", () => {
		const old = savedLayout.read('{"sidebarWidth":300,"sidebarVisible":false}')
		expect(old).toMatchObject({
			sidebarWidth: 300,
			sidebarVisible: false,
			sidebarSide: "Left",
			sidebarAutoHide: false,
			sidebarDelay: 150,
		})
		expect(savedLayout.read(savedLayout.write({ ...old, sidebarDelay: 750 })).sidebarDelay).toBe(500)
		expect(savedLayout.read(savedLayout.write({ ...old, sidebarDelay: -1 })).sidebarDelay).toBe(0)
	})

	it("brings a width that is out of range back into it", () => {
		const { sidebarWidth } = savedLayout.read(
			savedLayout.write({ sidebarWidth: 5, sidebarVisible: true }),
		)
		expect(sidebarWidth).toBeGreaterThan(5)
	})

	it("shows the window's buttons for a layout saved before they could be hidden", () => {
		expect(savedLayout.read('{"sidebarWidth":300,"sidebarVisible":true}').windowButtonsShown).toBe(true)
	})

	it("shows Bark's own icon for a layout saved before it could change, or with one this Bark does not know", () => {
		expect(savedLayout.read('{"sidebarWidth":300,"sidebarVisible":true}').appIcon).toBe("Default")
		const later = savedLayout.read('{"sidebarWidth":300,"sidebarVisible":false,"appIcon":"Neon"}')
		expect(later.appIcon).toBe("Default")
		expect(later.sidebarVisible).toBe(false)
	})

	it("keeps the window solid for a layout saved before it could be see-through", () => {
		expect(savedLayout.read('{"sidebarWidth":300,"sidebarVisible":true}').windowOpacity).toBe(1)
	})

	it("searches Google for a layout saved before the engine could be chosen", () => {
		expect(savedLayout.read('{"sidebarWidth":300,"sidebarVisible":true}').searchEngine).toEqual({
			_tag: "Google",
		})
	})

	it("searches Google rather than with a custom template that cannot search", () => {
		const text = savedLayout.write({
			sidebarWidth: 300,
			sidebarVisible: true,
			searchEngine: { _tag: "Custom", template: "javascript:alert('%s')" },
		})
		expect(savedLayout.read(text).searchEngine).toEqual({ _tag: "Google" })
	})

	it("asks before quitting for a layout saved before ⌘Q asked", () => {
		expect(savedLayout.read('{"sidebarWidth":300,"sidebarVisible":true}').confirmQuit).toBe(true)
	})

	it("never lets the window be clearer than its least opacity", () => {
		const { windowOpacity } = savedLayout.read(
			savedLayout.write({ sidebarWidth: SIDEBAR_WIDTH, sidebarVisible: true, windowOpacity: 0 }),
		)
		expect(windowOpacity).toBe(MIN_WINDOW_OPACITY)
	})
})

describe("savedIntro", () => {
	it("has not played for a profile with no file, and has once it is written", () => {
		expect(savedIntro.read(undefined)).toBe(false)
		expect(savedIntro.read(savedIntro.write({ played: true }))).toBe(true)
	})
})

describe("savedAgent", () => {
	it("is off until it is turned on, and keeps a choice already made", () => {
		expect(savedAgent.read(undefined)).toBe(false)
		expect(savedAgent.read("not json")).toBe(false)
		expect(savedAgent.read(savedAgent.write({ enabled: true }))).toBe(true)
		expect(savedAgent.read(savedAgent.write({ enabled: false }))).toBe(false)
	})
})

describe("savedTelemetry", () => {
	it("has not asked on a first launch, and offers sharing", () => {
		expect(savedTelemetry.read(undefined)).toEqual({
			installId: null,
			enabled: true,
			asked: false,
			version: null,
			active: null,
		})
	})

	it("reads a damaged file as asked and off, so a choice to stop is never undone", () => {
		expect(savedTelemetry.read("{}")).toEqual({
			installId: null,
			enabled: false,
			asked: true,
			version: null,
			active: null,
		})
	})

	it("keeps the choice of an install saved before there was a question", () => {
		expect(savedTelemetry.read('{"installId":"id","enabled":true,"version":"0.1.13"}')).toEqual({
			installId: "id",
			enabled: true,
			asked: true,
			version: "0.1.13",
			active: null,
		})
	})

	it("reads back what was written", () => {
		const unanswered = { installId: "id", enabled: true, asked: false, version: null, active: null }
		expect(savedTelemetry.read(savedTelemetry.write(unanswered))).toEqual(unanswered)
		const declined = {
			installId: "id",
			enabled: false,
			asked: true,
			version: "0.1.13",
			active: "2026-12-06",
		}
		expect(savedTelemetry.read(savedTelemetry.write(declined))).toEqual(declined)
	})
})

describe("savedTabs", () => {
	it("reads a missing file as no tabs, and tabs back as they were written", () => {
		const tabs = [
			{ url: "https://effect.website/", zone: "Pinned" as const, title: "Effect", favicon: null },
		]
		expect(savedTabs.read(undefined)).toEqual([])
		expect(savedTabs.read(savedTabs.write(tabs))).toEqual(tabs)
	})

	it("reads folders back with the tabs in them", () => {
		const entries = [
			{ kind: "Folder" as const, id: "work", name: "Work", collapsed: true },
			{ url: "https://effect.website/", zone: "Pinned" as const, title: "Effect", folder: "work" },
		]
		expect(savedTabs.read(savedTabs.write(entries))).toEqual(entries)
	})

	it("leaves out an entry it cannot read, a later Bark's say, and keeps the rest", () => {
		const effect = { url: "https://effect.website/", zone: "Pinned" as const }
		const today = { url: "https://bark.example/", zone: "Today" as const }
		const text = JSON.stringify([effect, { kind: "Split", id: "s" }, today])
		expect(savedTabs.read(text)).toEqual([effect, today])
		expect(savedTabs.readable(text)).toBe("Partial")
		expect(savedTabs.readable(savedTabs.write([effect, today]))).toBe("Whole")
		expect(savedTabs.readable("{")).toBe("Unreadable")
	})
})

describe("savedClosedTabs", () => {
	const closed = (n: number) => ({ url: `https://a.example/${n}`, zone: "Today" as const, index: 0 })

	it("reads a missing file as none, and closed tabs back as they were written", () => {
		const tabs = [
			{
				...closed(0),
				title: "A",
				favicon: null,
				history: { entries: [{ url: "https://a.example/0", title: "A" }], index: 0 },
			},
		]
		expect(savedClosedTabs.read(undefined)).toEqual([])
		expect(savedClosedTabs.read(savedClosedTabs.write(tabs))).toEqual(tabs)
	})

	it("keeps only the latest that ⇧⌘T can bring back", () => {
		const tabs = Array.from({ length: 40 }, (_, n) => closed(n))
		const read = savedClosedTabs.read(savedClosedTabs.write(tabs))
		expect(read).toHaveLength(25)
		expect(read.at(-1)).toEqual(closed(39))
	})
})

describe("savedLiveFolders", () => {
	it("saves which folders there are, not what is in them: read back, each waits for its first read", () => {
		const folder = {
			id: LiveFolderId.make("folder-1"),
			source: "GitHubPullRequests" as const,
			name: "Pull Requests",
			collapsed: true,
			status: "Ready" as const,
			error: null,
			items: [
				{
					url: "https://github.com/a/b/pull/1",
					title: "PR 1",
					repository: "a/b",
					number: 1,
					role: "Author" as const,
					draft: false,
				},
			],
		}
		expect(savedLiveFolders.read(savedLiveFolders.write([folder]))).toEqual([
			{ ...folder, status: "Loading", items: [] },
		])
		expect(savedLiveFolders.read(undefined)).toEqual([])
	})
})

describe("savedPinnedExtensions", () => {
	it("tells a profile that never saved its pins from one that pinned none", () => {
		expect(Option.isNone(savedPinnedExtensions.read(undefined))).toBe(true)
		expect(savedPinnedExtensions.read(savedPinnedExtensions.write(new Set()))).toEqual(
			Option.some(new Set()),
		)
	})

	it("reads back the pinned ids", () => {
		const pinned = new Set(["aaaa", "bbbb"])
		expect(savedPinnedExtensions.read(savedPinnedExtensions.write(pinned))).toEqual(Option.some(pinned))
	})
})

describe("savedHistory", () => {
	it("reads back what it wrote", () => {
		const history = [{ url: "https://a.example/", title: "A", favicon: null, lastVisit: 1 }]
		expect(savedHistory.read(savedHistory.write(history))).toEqual(history)
	})

	it("drops only the entries it cannot read", () => {
		const text = '[{"url":"https://a.example/","title":"A","favicon":null,"lastVisit":1},{"url":3}]'
		expect(savedHistory.read(text).map((entry) => entry.url)).toEqual(["https://a.example/"])
	})

	it("reads a missing or broken file as no history", () => {
		expect(savedHistory.read(undefined)).toEqual([])
		expect(savedHistory.read("{")).toEqual([])
	})
})
