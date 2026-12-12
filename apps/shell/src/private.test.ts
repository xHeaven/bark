import { privatePartition, profilePartition } from "./engine/electron/partition.ts"
import {
	type BrowserState,
	DEFAULT_PROFILE_ID,
	DEFAULT_THEME_ID,
	DownloadId,
	FolderId,
	GroupId,
	LittleArcId,
	type Profile,
	ProfileIcon,
	ProfileId,
	SIDEBAR_WIDTH,
	SplitId,
	type Tab,
	TabId,
} from "@bark/protocol"
import { describe, expect, it } from "vitest"
import { agentView, privateProfileId, privateProfileMeta, savedProfilesOf } from "./private.ts"
import { encodeSavedProfiles, readProfiles } from "./profiles.ts"

const privateId = privateProfileId("a1b2c3d4")
const work = ProfileId.make("work")

/** A profile saved as any but the Private one is. */
const meta = (id: ProfileId, name: string) => ({
	id,
	name,
	themeId: DEFAULT_THEME_ID,
	icon: ProfileIcon.cases.Glyph.make({ name: "home" }),
	private: false,
})

const tab = (id: string): Tab => ({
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
})

const profileView = (id: ProfileId, tabs: ReadonlyArray<Tab>, isPrivate: boolean): Profile => ({
	id,
	name: isPrivate ? "Private" : "Personal",
	themeId: DEFAULT_THEME_ID,
	icon: { _tag: "Glyph", name: "home" },
	tabs,
	activeTabId: tabs[0]?.id ?? null,
	private: isPrivate,
})

const download = (id: string) => ({
	id: DownloadId.make(id),
	name: `${id}.zip`,
	url: `https://${id}.example/${id}.zip`,
	state: "Completed" as const,
	receivedBytes: 1,
	totalBytes: 1,
	startedAt: 0,
})

/** The Personal profile with `personal`, beside the Private one with `hidden`, `active` on screen. */
const state = (active: ProfileId, personal: Tab, hidden: Tab): BrowserState => ({
	profiles: [profileView(DEFAULT_PROFILE_ID, [personal], false), profileView(privateId, [hidden], true)],
	activeProfileId: active,
	tabs: [active === privateId ? hidden : personal],
	activeTabId: active === privateId ? hidden.id : personal.id,
	extensions: [],
	supportsExtensions: true,
	extensionInstall: null,
	chromiumImport: null,
	defaultBrowserRoute: "Direct",
	sidebarVisible: true,
	sidebarSide: "Left",
	sidebarAutoHide: false,
	sidebarDelay: 150,
	sidebarFloating: false,
	sidebarWidth: SIDEBAR_WIDTH,
	addressBar: "Sidebar",
	overlay: { _tag: "Find", request: 1, searched: true, matches: 2, active: 1 },
	site: null,
	prompt: null,
	signIn: null,
	themes: [],
	themeId: DEFAULT_THEME_ID,
	appearance: "Light",
	arcImport: null,
	downloads: [download("public"), download("hidden")],
	groups: [
		{ id: GroupId.make("g1"), name: "Mine", color: "Blue", collapsed: false, tabs: [personal.id] },
		{ id: GroupId.make("g2"), name: "Theirs", color: "Red", collapsed: false, tabs: [hidden.id] },
	],
	mods: [],
	liveFolders: [],
	archive: { after: "12Hours", tabs: [] },
	closedTabs: 2,
	folders: [
		{
			id: FolderId.make("f1"),
			profile: DEFAULT_PROFILE_ID,
			name: "Work",
			collapsed: false,
			parent: null,
			at: 0,
		},
		{
			id: FolderId.make("f2"),
			profile: privateId,
			name: "Hidden",
			collapsed: false,
			parent: null,
			at: 0,
		},
	],
	renamingFolder: null,
	renamingTab: null,
	splits: [{ id: SplitId.make("s1"), tabs: [hidden.id, TabId.make("p2")], sizes: [0.5, 0.5] }],
	agent: { enabled: true, clients: 0, driving: [] },
	nowPlaying: [],
	peek: null,
	menu: null,
	littleArcs: [
		{
			id: LittleArcId.make("1"),
			profile: privateId,
			url: "https://little.example",
			title: "Little",
			favicon: null,
			loading: false,
			canGoBack: false,
			canGoForward: false,
			toast: null,
		},
	],
	defaultBrowser: true,
	update: { version: "1.0.0", status: { _tag: "Idle" }, manual: false } as never,
	usageSharing: false,
	usageAsked: true,
	windowOpacity: 1,
	windowTranslucency: "Live",
	confirmQuit: true,
	searchEngine: { _tag: "Google" } as never,
	appIcon: "Default",
	toast: null,
	windowButtons: "System",
})

describe("the Private profile", () => {
	it("lives in a session of its own that is kept in memory, and a new one is a new session", () => {
		expect(privatePartition(privateId).startsWith("persist:")).toBe(false)
		expect(privatePartition(privateProfileId("other"))).not.toBe(privatePartition(privateId))
		expect(profilePartition(privateId).startsWith("persist:")).toBe(true)
		expect(privateProfileMeta(privateId).name).toBe("Private")
	})

	it("is never saved in profiles.json, and the profile before it is the one that comes back", () => {
		const personal = meta(DEFAULT_PROFILE_ID, "Personal")
		const workMeta = meta(work, "Work")
		const hidden = { ...privateProfileMeta(privateId), private: true }
		const saved = savedProfilesOf([personal, hidden, workMeta], privateId, work)
		expect(saved.profiles.map((each) => each.id)).toEqual([DEFAULT_PROFILE_ID, work])
		expect(saved.active).toBe(work)
		const text = encodeSavedProfiles(saved)
		expect(text).not.toContain("private")
		expect(text).not.toContain("Private")
		// Read back at the next launch there is no Private profile, and Work is on screen.
		const read = readProfiles(text, DEFAULT_THEME_ID)
		expect(read.profiles.map((each) => each.id)).toEqual([DEFAULT_PROFILE_ID, work])
		expect(read.active).toBe(work)
	})

	it("keeps the profile on screen as the active one when it is not Private", () => {
		const personal = meta(DEFAULT_PROFILE_ID, "Personal")
		const hidden = { ...privateProfileMeta(privateId), private: true }
		expect(savedProfilesOf([personal, hidden], DEFAULT_PROFILE_ID, DEFAULT_PROFILE_ID).active).toBe(
			DEFAULT_PROFILE_ID,
		)
		// The profile shown before it went away meanwhile: the first one is.
		expect(savedProfilesOf([personal, hidden], privateId, work).active).toBe(DEFAULT_PROFILE_ID)
	})
})

describe("agentView", () => {
	const personal = tab("p1")
	const hidden = tab("hidden")
	const parts = { tabs: new Set([hidden.id]), downloads: new Set([DownloadId.make("hidden")]) }

	it("shows agents the Private profile by name alone, and none of what it holds", () => {
		const seen = agentView(state(DEFAULT_PROFILE_ID, personal, hidden), parts)
		const text = JSON.stringify(seen)
		expect(text).not.toContain(hidden.url)
		expect(text).not.toContain("little.example")
		expect(seen.profiles.find((each) => each.private)).toMatchObject({ tabs: [], activeTabId: null })
		expect(seen.tabs).toEqual([personal])
		expect(seen.downloads.map((each) => each.id)).toEqual(["public"])
		expect(seen.groups.map((each) => each.name)).toEqual(["Mine"])
		expect(seen.splits).toEqual([])
		expect(seen.folders.map((each) => each.name)).toEqual(["Work"])
		expect(seen.littleArcs).toEqual([])
	})

	it("shows no tab, site or overlay while the Private profile is on screen", () => {
		const seen = agentView(state(privateId, personal, hidden), parts)
		expect(JSON.stringify(seen)).not.toContain(hidden.url)
		expect(seen.activeProfileId).toBe(privateId)
		expect(seen.tabs).toEqual([])
		expect(seen.activeTabId).toBeNull()
		expect(seen.overlay).toBeNull()
		expect(seen.closedTabs).toBe(0)
	})

	it("leaves a browser with no Private profile as it is", () => {
		const plain = state(DEFAULT_PROFILE_ID, personal, hidden)
		const without = { ...plain, profiles: plain.profiles.filter((each) => !each.private) }
		expect(agentView(without, { tabs: new Set(), downloads: new Set() })).toBe(without)
	})
})
