import {
	type ArchivedTab,
	type HistoryEntry,
	ArchivedTabId,
	type BrowserState,
	DEFAULT_PROFILE_ID,
	DEFAULT_THEME_ID,
	ONE_PASSWORD_MOD,
	PRESET_THEMES,
	SplitId,
	type Tab,
	TabId,
} from "@bark/protocol"
import { describe, expect, it } from "vitest"
import { archiveMatches, inlineCompletion, PaletteItem, paletteSections } from "./results.ts"

const tab = (id: string, title: string, url: string): Tab => ({
	id: TabId.make(id),
	url,
	title,
	zone: "Today",
	folder: null,
	favicon: null,
	tint: null,
	color: null,
	loading: false,
	canGoBack: false,
	canGoForward: false,
	audible: false,
	muted: false,
	problem: null,
	waking: false,
	asleep: false,
	snapshot: null,
	certificateError: false,
	name: null,
})

const tabs = [
	tab("1", "Effect UI", "https://github.com/Effect-TS/ui"),
	tab("2", "Hacker News", "https://news.ycombinator.com/"),
	tab("3", "Arc Browser", "https://arc.net/"),
]

const browser: BrowserState = {
	profiles: [
		{
			id: DEFAULT_PROFILE_ID,
			name: "Personal",
			themeId: DEFAULT_THEME_ID,
			icon: { _tag: "Glyph", name: "home" },
			tabs,
			activeTabId: TabId.make("1"),
			private: false,
		},
	],
	activeProfileId: DEFAULT_PROFILE_ID,
	tabs,
	activeTabId: TabId.make("1"),
	extensions: [],
	extensionInstall: null,
	sidebarVisible: true,
	sidebarSide: "Left",
	sidebarAutoHide: false,
	sidebarDelay: 150,
	sidebarFloating: false,
	sidebarWidth: 260,
	addressBar: "TopBar",
	overlay: { _tag: "Palette", mode: "NewTab" },
	site: null,
	prompt: null,
	signIn: null,
	arcImport: null,
	chromiumImport: null,
	supportsExtensions: true,
	themes: PRESET_THEMES,
	themeId: DEFAULT_THEME_ID,
	appearance: "Light",
	downloads: [],
	groups: [],
	mods: [],
	liveFolders: [],
	archive: { after: "12Hours", tabs: [] },
	closedTabs: 0,
	folders: [],
	renamingFolder: null,
	renamingTab: null,
	splits: [],
	agent: { enabled: true, clients: 0, driving: [] },
	nowPlaying: [],
	peek: null,
	menu: null,
	littleArcs: [],
	defaultBrowser: true,
	defaultBrowserRoute: "Direct",
	usageSharing: true,
	usageAsked: true,
	update: { version: "1.0.0", status: { _tag: "Idle" }, manual: false },
	toast: null,
	windowButtons: "System",
	windowOpacity: 1,
	windowTranslucency: "Live",
	confirmQuit: true,
	searchEngine: { _tag: "Google" },
	appIcon: "Default",
}

const archived = (id: string, title: string, url: string): ArchivedTab => ({
	id: ArchivedTabId.make(id),
	url,
	title,
	favicon: null,
	archivedAt: 0,
	reason: "Archived",
})

const label = (item: PaletteItem) =>
	PaletteItem.$match(item, {
		Go: ({ input }) => input,
		Search: ({ input }) => input,
		SwitchTab: ({ tab }) => tab.title,
		RestoreTab: ({ tab }) => tab.title,
		OpenHistory: ({ entry }) => entry.title,
		ModProvider: ({ title }) => title,
		ModView: ({ title }) => title,
		ModCommand: ({ title }) => title,
		RunAction: ({ title }) => title,
	})

const labels = (query: string, title: string, state: BrowserState = browser) =>
	paletteSections(state, [], query)
		.filter((section) => section.title === title)
		.flatMap((section) => section.items.map(label))

describe("paletteSections", () => {
	it("suggests the other open tabs and some actions before anything is typed", () => {
		const sections = paletteSections(browser, [], "")
		expect(sections.map((section) => section.title)).toEqual(["Open Tabs", "Suggestions"])
		expect(labels("", "Open Tabs")).toEqual(["Hacker News", "Arc Browser"])
		expect(labels("", "Suggestions")).toContain("Copy URL")
	})

	it("keeps the suggestions under the active tab's own address", () => {
		const titles = paletteSections(browser, [], "https://github.com/Effect-TS/ui").map(
			(each) => each.title,
		)
		expect(titles).toEqual(["Go to", "Open Tabs", "Suggestions"])
	})

	it("puts where the typed text goes first: an address as it resolves", () => {
		const first = paletteSections(browser, [], " example.com ")[0]?.items[0]
		expect(first).toMatchObject({ _tag: "Go", input: "example.com", url: "https://example.com" })
	})

	it("searches for text that is not an address", () => {
		const first = paletteSections(browser, [], "effect ui docs")[0]?.items[0]
		expect(first).toMatchObject({ _tag: "Search", input: "effect ui docs" })
	})

	it("searches with the engine chosen, and never runs script typed as an address", () => {
		const ddg: BrowserState = { ...browser, searchEngine: { _tag: "DuckDuckGo" } }
		expect(paletteSections(ddg, [], "effect ui docs")[0]?.items[0]).toMatchObject({ _tag: "Search" })
		expect(paletteSections(ddg, [], "javascript:alert(1)")[0]?.items[0]).toMatchObject({
			_tag: "Search",
			input: "javascript:alert(1)",
		})
	})

	it("matches open tabs by title and by URL, leaving out the active one", () => {
		expect(labels("hn", "Open Tabs")).toEqual(["Hacker News"])
		expect(labels("ycomb", "Open Tabs")).toEqual(["Hacker News"])
		expect(labels("effect", "Open Tabs")).toEqual([])
	})

	it("matches actions by name, with the name that fits the active tab", () => {
		expect(labels("pin", "Commands")[0]).toBe("Pin Tab")
		expect(labels("copy", "Commands")[0]).toBe("Copy URL")
	})

	it("finds actions by what they do as well as by name", () => {
		expect(labels("prefs", "Commands")[0]).toBe("Settings…")
		expect(labels("inspect", "Commands")[0]).toBe("Developer Tools")
		// The import names bookmarks outright, so it comes first; a Favorite is what Bark calls one.
		expect(labels("bookmark", "Commands").slice(0, 2)).toEqual([
			"Import Bookmarks and History…",
			"Add to Favorites",
		])
	})

	it("puts a command the text plainly names above searching for it", () => {
		const sections = paletteSections(browser, [], "settings")
		expect(sections.map((section) => section.title).slice(0, 2)).toEqual(["Commands", "Search"])
		expect(label(sections[0]?.items[0] ?? PaletteItem.Search({ input: "" }))).toBe("Settings…")
		expect(paletteSections(browser, [], "se")[0]?.title).toBe("Search")
		expect(paletteSections(browser, [], "example.com")[0]?.title).toBe("Go to")
	})

	it("still searches for a word that only begins part of a command, or one that closes something", () => {
		for (const query of ["video", "close", "space", "today", "browser", "view", "history", "g o"]) {
			expect(paletteSections(browser, [], query)[0]?.title).toBe("Search")
		}
	})

	it("does not run a command in place of a page the text completes to", () => {
		const visit = { url: "https://zoom.us/", title: "Zoom", favicon: null, lastVisit: 0 }
		expect(paletteSections(browser, [visit], "zoom")[0]?.title).toBe("Search")
		expect(paletteSections(browser, [], "zoom")[0]?.title).toBe("Commands")
	})

	it("ranks a name above a keyword the query begins", () => {
		expect(labels("side", "Commands")[0]).toBe("Toggle Sidebar")
		expect(labels("url", "Commands")[0]).toBe("Copy URL")
	})

	it("puts commands that fit above pages that barely match, and pages first when they match as well", () => {
		const visit = (url: string, title: string) => ({ url, title, favicon: null, lastVisit: 0 })
		const pages = [
			visit("https://example.com/s/e/t", "Some Example Text"),
			visit("https://blog.dev/sidebar-tips", "Tips for a toggled sidebar layout"),
		]
		const titles = paletteSections(browser, pages, "sidebar").map((section) => section.title)
		expect(titles.indexOf("Commands")).toBeLessThan(titles.indexOf("History"))
		const zoom = [visit("https://zoom.us/", "Zoom")]
		const zoomTitles = paletteSections(browser, zoom, "zoom").map((section) => section.title)
		expect(zoomTitles.indexOf("History")).toBeLessThan(zoomTitles.indexOf("Commands"))
	})

	it("offers only the tabs that can join the split when opening beside the page", () => {
		const splitting: BrowserState = {
			...browser,
			tabs: [...tabs, { ...tab("4", "Favorite", "https://example.com/"), zone: "Favorite" }],
			overlay: { _tag: "Palette", mode: "Split" },
			splits: [{ id: SplitId.make("s"), tabs: [TabId.make("1"), TabId.make("2")], sizes: [0.5, 0.5] }],
		}
		const sections = paletteSections(splitting, [], "")
		expect(sections.map((section) => section.title)).toEqual(["Open Tabs"])
		expect(sections.flatMap((section) => section.items.map(label))).toEqual(["Arc Browser"])
		expect(paletteSections(splitting, [], "copy").map((section) => section.title)).toEqual(["Search"])
	})

	it("leaves out actions that cannot run now", () => {
		expect(labels("back", "Commands")).not.toContain("Back")
		const withHistory = { ...browser, tabs: tabs.map((each) => ({ ...each, canGoBack: true })) }
		const titles = paletteSections(withHistory, [], "back").flatMap((section) => section.items.map(label))
		expect(titles).toContain("Back")
	})

	it("finds pages the profile visited before under the open tabs, but not those a tab is on", () => {
		const visit = (url: string, title: string) => ({ url, title, favicon: null, lastVisit: 0 })
		const withHistory = [
			visit("https://arc.net/max", "Arc Max"),
			visit("https://arc.net/", "Arc Browser"),
			visit("https://effect.website/docs", "Effect Documentation"),
		]
		const titled = (query: string, title: string) =>
			paletteSections(browser, withHistory, query)
				.filter((section) => section.title === title)
				.flatMap((section) => section.items.map(label))
		const titles = paletteSections(browser, withHistory, "arc").map((section) => section.title)
		expect(titles.indexOf("Open Tabs")).toBeLessThan(titles.indexOf("History"))
		expect(titled("arc", "Open Tabs")).toContain("Arc Browser")
		expect(titled("arc", "History")).toEqual(["Arc Max"])
		expect(titled("docs", "History")).toEqual(["Effect Documentation"])
		expect(titled("", "History")).toEqual([])
	})

	it("finds the best pages of a full history as each letter is typed", () => {
		const full: Array<HistoryEntry> = Array.from({ length: 1000 }, (_, at) => ({
			url: `https://example.com/page/${at}`,
			title: `Unrelated page ${at}`,
			favicon: null,
			lastVisit: at,
		}))
		full.splice(500, 0, {
			url: "https://github.com/pulls",
			title: "Pull requests",
			favicon: null,
			lastVisit: 0,
		})
		const pages = (query: string) =>
			paletteSections(browser, full, query)
				.filter((section) => section.title === "History")
				.flatMap((section) => section.items.map(label))
		expect(pages("p")).toHaveLength(6)
		for (const query of ["pu", "pul", "pull", "pull r", "pull req"]) {
			expect(pages(query)).toEqual(["Pull requests"])
		}
		expect(pages("pullz")).toEqual([])
		expect(pages("page 999")[0]).toBe("Unrelated page 999")
	})
})

describe("archived tabs in the palette", () => {
	const withArchive: BrowserState = {
		...browser,
		archive: {
			after: "12Hours",
			tabs: [
				archived("a", "Effect Docs", "https://effect.website/docs"),
				archived("b", "Arc Browser", "https://arc.net/"),
			],
		},
	}

	it("lists the archived tabs that match, under their own heading", () => {
		expect(labels("docs", "Archive", withArchive)).toEqual(["Effect Docs"])
		expect(labels("effect.website", "Archive", withArchive)).toEqual(["Effect Docs"])
	})

	it("leaves out an archived tab whose address is open again", () => {
		expect(labels("arc", "Archive", withArchive)).toEqual([])
	})

	it("offers none before anything is typed", () => {
		expect(paletteSections(withArchive, [], "").map((section) => section.title)).not.toContain("Archive")
	})
})

describe("archiveMatches", () => {
	const tabs = [
		archived("a", "Effect Docs", "https://effect.website/docs"),
		archived("b", "", "https://news.ycombinator.com/"),
	]

	it("lists every tab, as it is ordered, with nothing typed", () => {
		expect(archiveMatches(tabs, "  ").map((tab) => tab.id)).toEqual(["a", "b"])
	})

	it("matches by title, or by address for a tab without one", () => {
		expect(archiveMatches(tabs, "effect").map((tab) => tab.id)).toEqual(["a"])
		expect(archiveMatches(tabs, "ycomb").map((tab) => tab.id)).toEqual(["b"])
	})
})

describe("inlineCompletion", () => {
	const visit = (url: string, visits: number, lastVisit = 0): HistoryEntry => ({
		url,
		title: "",
		favicon: null,
		lastVisit,
		visits,
	})
	const history = [
		visit("https://dash.cloudflare.com/login", 3, 5),
		visit("https://dash.cloudflare.com/abc/workers", 4, 4),
		visit("https://www.dashlane.com/", 5, 3),
		visit("https://github.com/Effect-TS/ui/pulls", 2, 2),
		visit("https://github.com/Effect-TS/effect", 1, 6),
	]

	it("completes to the site visited most, counting all its pages", () => {
		expect(inlineCompletion(history, [], "dash")).toEqual({
			text: "dash.cloudflare.com",
			url: "https://dash.cloudflare.com/",
		})
		expect(inlineCompletion(history, [], "dash.")?.text).toBe("dash.cloudflare.com")
		expect(inlineCompletion(history, [], "dashl")?.text).toBe("dashlane.com")
	})

	it("keeps what was typed, `www.` and capitals included", () => {
		expect(inlineCompletion(history, [], "www.dashl")?.text).toBe("www.dashlane.com")
		expect(inlineCompletion(history, [], "DASH.c")?.text).toBe("DASH.cloudflare.com")
	})

	it("completes to a page once a path is typed, the one visited most", () => {
		expect(inlineCompletion(history, [], "github.com/E")).toEqual({
			text: "github.com/Effect-TS/ui/pulls",
			url: "https://github.com/Effect-TS/ui/pulls",
		})
	})

	it("counts open tabs as visits", () => {
		expect(inlineCompletion([], tabs, "news")?.text).toBe("news.ycombinator.com")
	})

	it("completes nothing that is already whole, has a space, or names a scheme", () => {
		expect(inlineCompletion(history, [], "dashlane.com")).toBeNull()
		expect(inlineCompletion(history, [], "dash board")).toBeNull()
		expect(inlineCompletion(history, [], "https://dash")).toBeNull()
		expect(inlineCompletion(history, [], "")).toBeNull()
		expect(inlineCompletion(history, [], "zzz")).toBeNull()
	})

	it("is offered first, above what was typed", () => {
		const completion = inlineCompletion(history, [], "dash.")
		const [first] = paletteSections(browser, history, "dash.", completion)
		expect(first?.items).toMatchObject([
			{ _tag: "Go", input: "dash.cloudflare.com", url: "https://dash.cloudflare.com/" },
			{ _tag: "Search", input: "dash." },
		])
	})

	it("does not promote Clear Cache above searching for 'clear'", () => {
		const [first] = paletteSections(browser, history, "clear", null)
		expect(first?.items[0]?._tag).toBe("Search")
	})
})

describe("Bark mod commands", () => {
	it("finds the store by name and from the previous extension manager name", () => {
		expect(labels("bark store", "Commands")).toContain("Bark Store & Extensions…")
		expect(labels("manage extensions", "Commands")).toContain("Bark Store & Extensions…")
	})
	it("offers the current 1Password action only while available", () => {
		const mod = { enabled: true, rows: [], status: "Ready" as const, manifest: ONE_PASSWORD_MOD }
		for (const providerState of ["Missing", "Installed", "Installing", "Unsupported"] as const) {
			const state = { ...browser, mods: [{ ...mod, providerState }] }
			const expected =
				providerState === "Missing"
					? ["Install 1Password"]
					: providerState === "Installed"
						? ["Open 1Password"]
						: []
			expect(labels("1password", "Bark mods", state)).toEqual(expected)
		}
	})
	it("finds commands by keyword but keeps hidden and split-mode commands out of results", () => {
		const mod = {
			manifest: {
				manifestVersion: 1 as const,
				id: "tracker",
				name: "Counter",
				commands: [{ title: "Pomodoro guide", url: "https://example.org/" }],
				ui: {
					source: "start()",
					commands: [{ id: "log", title: "Log a session", height: 160, keywords: ["pomodoro"] }],
				},
			},
			enabled: true,
			rows: [],
			status: "Ready" as const,
		}
		const state: BrowserState = { ...browser, mods: [mod] }
		expect(labels("pomodoro", "Bark mods", state).sort()).toEqual(["Log a session", "Pomodoro guide"])
		expect(
			labels("pomodoro", "Bark mods", { ...state, mods: [{ ...mod, hidden: ["commands"] }] }),
		).toEqual([])
		expect(labels("pomodoro", "Bark mods", { ...state, mods: [{ ...mod, enabled: false }] })).toEqual([])
		expect(
			labels("pomodoro", "Bark mods", { ...state, overlay: { _tag: "Palette", mode: "Split" } }),
		).toEqual([])
		expect(paletteSections(state, [], "Log a session")[0]?.items[0]?._tag).toBe("Search")
	})
	it("finds enabled links without taking over Enter or split mode", () => {
		const state: BrowserState = {
			...browser,
			mods: [true, false].map((enabled) => ({
				enabled,
				rows: [],
				status: "Ready",
				manifest: {
					manifestVersion: 1,
					id: enabled ? "one" : "two",
					name: "Reader",
					commands: [
						{ title: enabled ? "Morning news" : "Morning sports", url: "https://example.org/" },
					],
				},
			})),
		}
		expect(labels("Morning", "Bark mods", state)).toEqual(["Morning news"])
		expect(paletteSections(state, [], "Morning news")[0]?.items[0]?._tag).toBe("Search")
		expect(
			labels("Morning", "Bark mods", { ...state, overlay: { _tag: "Palette", mode: "Split" } }),
		).toEqual([])
	})
})
