import { describe, expect, it } from "vitest"
import { ACTIONS, actionAvailable, actionOf, actionTitle, privateOnScreen } from "./actions.ts"
import {
	extensionIdOf,
	type BrowserState,
	clearedToday,
	DEFAULT_PROFILE_ID,
	evenSizes,
	SplitId,
	DEFAULT_THEME_ID,
	LiveFolderId,
	PRESET_THEMES,
	ProfileId,
	type Tab,
	TabId,
} from "./index.ts"
import { SIDEBAR_WIDTH } from "./sidebar.ts"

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

describe("actionAvailable", () => {
	it("leaves only the actions that need no tab when none is open", () => {
		const state = browser([], {})
		const available = ACTIONS.filter((action) => actionAvailable(action.id, state)).map(({ id }) => id)
		expect(available.toSorted()).toEqual(
			[
				"ImportFromArc",
				"ImportBookmarks",
				"NewTab",
				"OpenLocation",
				"OpenUiDevTools",
				"ToggleFullScreen",
				"ToggleSidebar",
				"SwitchAddressBar",
				"EditTheme",
				"ImportArcThemes",
				"NewProfile",
				"NewPrivateProfile",
				"ShowDownloads",
				"ShowArchive",
				"ToggleAgentControl",
				"InstallCommandLineTool",
				"PlayIntro",
				"ShowOnboarding",
				"ShowShortcuts",
				"SendFeedback",
				"ShowSettings",
				"ClearBrowsingData",
				"ClearCache",
				"NewPullRequestsFolder",
				"NewFolder",
				"CheckForUpdates",
				"AddExtension",
				"ManageExtensions",
				"ChangeAppIcon",
			].toSorted(),
		)
	})

	it("offers Close Private Profile only while there is one, and keeps it from what would keep its things", () => {
		const personal = browser([], {})
		expect(actionAvailable("NewPrivateProfile", personal)).toBe(true)
		expect(actionAvailable("ClosePrivateProfile", personal)).toBe(false)
		const privateId = ProfileId.make("private-1")
		const privateProfile = {
			id: privateId,
			name: "Private",
			themeId: DEFAULT_THEME_ID,
			icon: { _tag: "Glyph" as const, name: "moon" as const },
			tabs: [],
			activeTabId: null,
			private: true,
		}
		const beside = browser([], { profiles: [...personal.profiles, privateProfile] })
		expect(privateOnScreen(beside)).toBe(false)
		expect(actionAvailable("ClosePrivateProfile", beside)).toBe(true)
		expect(actionAvailable("ShowArchive", beside)).toBe(true)
		const inPrivate = { ...beside, activeProfileId: privateId }
		expect(privateOnScreen(inPrivate)).toBe(true)
		expect(actionAvailable("ClosePrivateProfile", inPrivate)).toBe(true)
		for (const id of [
			"EditTheme",
			"ImportArcThemes",
			"ImportFromArc",
			"ImportBookmarks",
			"ShowOnboarding",
			"ShowArchive",
			"AddExtension",
			"NewPullRequestsFolder",
		] as const)
			expect(actionAvailable(id, inPrivate)).toBe(false)
	})

	it("names the address bar's move by where it is now, offering Unified only off macOS", () => {
		const action = actionOf("SwitchAddressBar")
		expect(actionTitle(action, browser([], {}))).toBe("Move Address Bar to Sidebar")
		expect(actionTitle(action, browser([], { addressBar: "Sidebar" }))).toBe("Move Address Bar to Top")
		expect(actionTitle(action, browser([], { addressBar: "Sidebar", windowButtons: "Windows" }))).toBe(
			"Move Address Bar to Top",
		)
		expect(actionTitle(action, browser([], { addressBar: "TopBar", windowButtons: "Windows" }))).toBe(
			"Use Unified Top Bar",
		)
		expect(actionTitle(action, browser([], { addressBar: "Unified", windowButtons: "Windows" }))).toBe(
			"Move Address Bar to Sidebar",
		)
	})

	it("offers a Pull Requests folder only to a profile that has none", () => {
		const folder = {
			id: LiveFolderId.make("f"),
			profile: DEFAULT_PROFILE_ID,
			source: "GitHubPullRequests" as const,
			name: "Pull Requests",
			collapsed: false,
			status: "Loading" as const,
			error: null,
			items: [],
		}
		expect(actionAvailable("NewPullRequestsFolder", browser([], {}))).toBe(true)
		expect(actionAvailable("NewPullRequestsFolder", browser([], { liveFolders: [folder] }))).toBe(false)
		const elsewhere = { ...folder, profile: ProfileId.make("work") }
		expect(actionAvailable("NewPullRequestsFolder", browser([], { liveFolders: [elsewhere] }))).toBe(true)
	})

	it("offers to make Bark the default browser only while it is not", () => {
		expect(actionAvailable("MakeDefaultBrowser", browser([], {}))).toBe(false)
		expect(actionAvailable("MakeDefaultBrowser", browser([], { defaultBrowser: false }))).toBe(true)
	})

	it("offers Restart to Update once an update is downloaded, and no second check while the user's runs", () => {
		const status = (tag: "Checking" | "Downloading" | "UpToDate") => ({
			update: { version: "1.0.0", status: { _tag: tag }, manual: true },
		})
		const ready = {
			update: { version: "1.0.0", status: { _tag: "Ready" as const, version: "1.1.0" }, manual: false },
		}
		expect(actionAvailable("RestartToUpdate", browser([], {}))).toBe(false)
		expect(actionAvailable("RestartToUpdate", browser([], ready))).toBe(true)
		expect(actionAvailable("CheckForUpdates", browser([], ready))).toBe(true)
		expect(actionAvailable("CheckForUpdates", browser([], status("Checking")))).toBe(false)
		expect(actionAvailable("CheckForUpdates", browser([], status("Downloading")))).toBe(false)
		expect(actionAvailable("CheckForUpdates", browser([], status("UpToDate")))).toBe(true)
	})

	it("lets the user join a quiet check that is running", () => {
		const quiet = (tag: "Checking" | "Downloading") => ({
			update: { version: "1.0.0", status: { _tag: tag }, manual: false },
		})
		expect(actionAvailable("CheckForUpdates", browser([], quiet("Checking")))).toBe(true)
		expect(actionAvailable("CheckForUpdates", browser([], quiet("Downloading")))).toBe(true)
	})

	it("offers Back and Forward only when the active tab has history that way", () => {
		const state = browser([tab("a", { canGoBack: true })], {})
		expect(actionAvailable("GoBack", state)).toBe(true)
		expect(actionAvailable("GoForward", state)).toBe(false)
	})

	it("offers Reopen Closed Tab only while the profile has a closed tab to bring back", () => {
		expect(actionAvailable("ReopenClosedTab", browser([], {}))).toBe(false)
		expect(actionAvailable("ReopenClosedTab", browser([], { closedTabs: 1 }))).toBe(true)
	})

	it("offers Open in Tab only while Peek is open", () => {
		expect(actionAvailable("OpenInTab", browser([tab("a", {})], {}))).toBe(false)
		expect(actionAvailable("OpenInTab", browser([tab("a", {})], { overlay: { _tag: "Peek" } }))).toBe(
			true,
		)
	})

	it("offers Clear Today only while a Today tab besides the one in front is open", () => {
		expect(actionAvailable("ClearToday", browser([tab("a", { zone: "Pinned" })], {}))).toBe(false)
		expect(actionAvailable("ClearToday", browser([tab("a", {})], {}))).toBe(false)
		expect(actionAvailable("ClearToday", browser([tab("a", {})], { activeTabId: null }))).toBe(true)
		expect(actionAvailable("ClearToday", browser([tab("a", {}), tab("b", {})], {}))).toBe(true)
	})

	it("keeps the tab in front and the rest of its split when clearing Today", () => {
		const tabs = [tab("a", {}), tab("b", {}), tab("c", {}), tab("d", { zone: "Pinned" })]
		const split = { id: SplitId.make("s"), tabs: [TabId.make("a"), TabId.make("b")], sizes: [0.5, 0.5] }
		expect(clearedToday(tabs, [], TabId.make("a")).map((each) => each.id)).toEqual(["b", "c"])
		expect(clearedToday(tabs, [split], TabId.make("a")).map((each) => each.id)).toEqual(["c"])
		expect(clearedToday(tabs, [], TabId.make("d")).map((each) => each.id)).toEqual(["a", "b", "c"])
	})

	it("offers Reset Sidebar Width only once the sidebar was resized", () => {
		expect(actionAvailable("ResetSidebarWidth", browser([], {}))).toBe(false)
		expect(actionAvailable("ResetSidebarWidth", browser([], { sidebarWidth: 320 }))).toBe(true)
	})

	it("splits the active tab until its split holds four, and never a Favorite", () => {
		const ids = ["a", "b", "c", "d"].map((id) => TabId.make(id))
		const tabs = ids.map((id) => tab(id, {}))
		const split = (members: ReadonlyArray<TabId>) => ({
			id: SplitId.make("s"),
			tabs: members,
			sizes: evenSizes(members.length),
		})
		expect(actionAvailable("SplitView", browser(tabs, {}))).toBe(true)
		expect(actionAvailable("SplitView", browser(tabs, { splits: [split(ids.slice(0, 3))] }))).toBe(true)
		expect(actionAvailable("SplitView", browser(tabs, { splits: [split(ids)] }))).toBe(false)
		expect(actionAvailable("SplitView", browser([tab("a", { zone: "Favorite" })], {}))).toBe(false)
	})

	it("separates only a split the active tab is in", () => {
		const tabs = [tab("a", {}), tab("b", {}), tab("c", {})]
		const split = { id: SplitId.make("s"), tabs: [TabId.make("b"), TabId.make("c")], sizes: [0.5, 0.5] }
		expect(actionAvailable("SeparateSplit", browser(tabs, { splits: [split] }))).toBe(false)
		expect(
			actionAvailable(
				"SeparateSplit",
				browser(tabs, { splits: [split], activeTabId: TabId.make("c") }),
			),
		).toBe(true)
	})

	it("cycles tabs only when there is another tab to go to", () => {
		expect(actionAvailable("NextTab", browser([tab("a", {})], {}))).toBe(false)
		expect(actionAvailable("NextTab", browser([tab("a", {}), tab("b", {})], {}))).toBe(true)
	})
})

describe("actionTitle", () => {
	it("names the pin and favorite actions for where the active tab is", () => {
		const pinned = browser([tab("a", { zone: "Pinned" })], {})
		const today = browser([tab("a", {})], {})
		const favorite = browser([tab("a", { zone: "Favorite" })], {})
		expect(actionTitle(actionOf("TogglePin"), pinned)).toBe("Unpin Tab")
		expect(actionTitle(actionOf("TogglePin"), today)).toBe("Pin Tab")
		expect(actionTitle(actionOf("ToggleFavorite"), favorite)).toBe("Remove from Favorites")
		expect(actionTitle(actionOf("ToggleFavorite"), today)).toBe("Add to Favorites")
	})

	it("names agent control for what it would do", () => {
		const on = browser([], {})
		const off = browser([], { agent: { enabled: false, clients: 0, driving: [] } })
		expect(actionTitle(actionOf("ToggleAgentControl"), on)).toBe("Turn Off Agent Control")
		expect(actionTitle(actionOf("ToggleAgentControl"), off)).toBe("Turn On Agent Control")
	})
})

describe("extensionIdOf", () => {
	const id = "eimadpbcbfnmbkopoojfekhnkhdbieeh"
	it("finds the id in a Web Store link, or as typed", () => {
		expect(extensionIdOf(`https://chromewebstore.google.com/detail/dark-reader/${id}?hl=en`)).toBe(id)
		expect(extensionIdOf(`  ${id.toUpperCase()} `)).toBe(id)
	})

	it("finds none in anything else", () => {
		expect(extensionIdOf("dark reader")).toBe(null)
		expect(extensionIdOf("https://example.com/")).toBe(null)
	})
})
