import {
	type BrowserState,
	DEFAULT_PROFILE_ID,
	DEFAULT_THEME_ID,
	evenSizes,
	PRESET_THEMES,
	SIDEBAR_WIDTH,
	SplitId,
	type Tab,
	TabId,
} from "@bark/protocol"
import { describe, expect, it } from "vitest"
import { selectsAhead, stillSelecting, withActive } from "./selection.ts"

const tab = (id: string, overrides: Partial<Tab>): Tab => ({
	id: TabId.make(id),
	url: `https://${id}.example`,
	title: id,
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
	...overrides,
})

const browser = (tabs: ReadonlyArray<Tab>, overrides: Partial<BrowserState>): BrowserState => ({
	profiles: [
		{
			id: DEFAULT_PROFILE_ID,
			name: "Personal",
			themeId: DEFAULT_THEME_ID,
			icon: { _tag: "Glyph", name: "home" },
			tabs,
			activeTabId: tabs[0]?.id ?? null,
			private: false,
		},
	],
	activeProfileId: DEFAULT_PROFILE_ID,
	tabs,
	activeTabId: tabs[0]?.id ?? null,
	extensions: [],
	extensionInstall: null,
	sidebarVisible: true,
	sidebarSide: "Left",
	sidebarAutoHide: false,
	sidebarDelay: 150,
	sidebarFloating: false,
	sidebarWidth: SIDEBAR_WIDTH,
	addressBar: "TopBar",
	overlay: null,
	arcImport: null,
	chromiumImport: null,
	site: null,
	prompt: null,
	signIn: null,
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
	...overrides,
})

const [a, b, c] = ["a", "b", "c"].map((id) => tab(id, {}))
const shown = browser([a!, b!, c!], {})
const id = (name: string) => TabId.make(name)

describe("selectsAhead", () => {
	it("draws another tab of the profile on screen selected at once", () => {
		expect(selectsAhead(shown, id("b"))).toBe(true)
	})

	it("leaves the tab already selected, and tabs the profile does not have, to the shell", () => {
		expect(selectsAhead(shown, id("a"))).toBe(false)
		expect(selectsAhead(shown, id("elsewhere"))).toBe(false)
	})

	it("leaves a split, the one clicked into or the one on screen, to the shell", () => {
		const split = { id: SplitId.make("s"), tabs: [id("b"), id("c")], sizes: evenSizes(2) }
		expect(selectsAhead(browser([a!, b!, c!], { splits: [split] }), id("b"))).toBe(false)
		const onScreen = browser([a!, b!, c!], { splits: [split], activeTabId: id("b") })
		expect(selectsAhead(onScreen, id("a"))).toBe(false)
	})
})

describe("withActive", () => {
	it("selects the tab for the address bar and for the profile's rows alike", () => {
		const drawn = withActive(shown, id("b"))
		expect(drawn.activeTabId).toBe(id("b"))
		expect(drawn.profiles.find((profile) => profile.id === shown.activeProfileId)?.activeTabId).toBe(
			id("b"),
		)
	})
})

describe("stillSelecting", () => {
	const clicked = { id: id("b"), from: id("a") }

	it("stays ahead while the shell's state still has the tab from before the click", () => {
		expect(stillSelecting(clicked, shown)).toBe(clicked)
	})

	it("lets go once the shell selects the tab", () => {
		expect(stillSelecting(clicked, browser([a!, b!, c!], { activeTabId: id("b") }))).toBeNull()
	})

	it("lets go once the shell has moved on to another tab, so a later Ctrl-Tab is not covered up", () => {
		expect(stillSelecting(clicked, browser([a!, b!, c!], { activeTabId: id("c") }))).toBeNull()
	})

	it("lets go once the tab is gone", () => {
		expect(stillSelecting(clicked, browser([a!, c!], {}))).toBeNull()
		expect(stillSelecting(null, shown)).toBeNull()
	})
})
