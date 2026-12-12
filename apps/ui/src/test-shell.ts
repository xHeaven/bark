/** An empty profile and a shell that records commands for Effect UI tests. */
import {
	type BrowserState,
	DEFAULT_PROFILE_ID,
	DEFAULT_THEME_ID,
	PRESET_THEMES,
	type ShellCommand,
} from "@bark/protocol"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Stream } from "effect"
import { ShellBridge } from "./ShellBridge.ts"

export const testBrowser: BrowserState = {
	profiles: [
		{
			id: DEFAULT_PROFILE_ID,
			name: "Personal",
			themeId: DEFAULT_THEME_ID,
			icon: { _tag: "Glyph", name: "home" },
			tabs: [],
			activeTabId: null,
			private: false,
		},
	],
	activeProfileId: DEFAULT_PROFILE_ID,
	tabs: [],
	activeTabId: null,
	extensions: [],
	extensionInstall: null,
	sidebarVisible: true,
	sidebarSide: "Left",
	sidebarAutoHide: false,
	sidebarDelay: 150,
	sidebarFloating: false,
	sidebarWidth: 260,
	addressBar: "TopBar",
	overlay: null,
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

export const TestHtmlHost = Layer.succeed(
	Html.Host,
	Html.Host.of({
		focus: () => undefined,
		blur: () => undefined,
		scrollIntoView: () => undefined,
		measure: () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0 }),
		select: () => undefined,
		requestSubmit: () => false,
		showPicker: () => false,
	}),
)

export const testShell = (sent: Array<ShellCommand>) =>
	Layer.succeed(
		ShellBridge,
		ShellBridge.of({
			states: Stream.never,
			histories: Stream.never,
			send: (command) => Effect.sync(() => void sent.push(command)),
			sendNow: () => undefined,
		}),
	)
