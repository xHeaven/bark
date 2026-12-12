/** `BrowserState`, the whole of what the shell sends the UI on every change, and the window it draws. */
import { Schema } from "effect"
import { SearchEngine } from "./address.ts"
import { Archive } from "./archive.ts"
import { ProfileId } from "./profile.ts"
import { ArcImport } from "./arc.ts"
import { ChromiumImport } from "./chromium.ts"
import { Download } from "./downloads.ts"
import { LittleArc, Peek } from "./links.ts"
import { FolderId, PinnedFolder } from "./folders.ts"
import { AddressBarPlace, SidebarSide } from "./sidebar.ts"
import { ModView } from "./mod.ts"
import { LiveFolder } from "./live-folders.ts"
import { OpenMenu } from "./menu.ts"
import { Overlay, PaletteMode, PermissionPrompt, SignInPrompt, Site } from "./site.ts"
import { Scheme, Theme, ThemeId, WindowTranslucency } from "./theme.ts"
import { TabId } from "./tab-id.ts"
import { Toast } from "./toast.ts"
import { UpdateState } from "./updates.ts"
import { Tab, NowPlaying, Extension, ExtensionInstall, Profile, TabGroup, Split, AgentState } from "./tab.ts"

/** Who draws the window's buttons (`BrowserState.windowButtons`). */
export const WindowButtons = Schema.Literals(["System", "FullScreen", "Windows", "Hidden"])
export type WindowButtons = typeof WindowButtons.Type

/**
 * Whether Bark draws the window's buttons itself, off macOS, shown or not: there, and not under macOS's
 * traffic lights, Settings ▸ General offers to hide them, and shortcuts read Ctrl rather than ⌘.
 */
export const drawsOwnButtons = (buttons: WindowButtons): boolean =>
	buttons === "Windows" || buttons === "Hidden"

/**
 * Bark's icon in the macOS Dock (Settings ▸ Appearance ▸ App icon): its own, or one of the alternates drawn
 * after Arc's. Each is an Icon Composer document in `assets/brand`, rendered by the shell's build.
 */
export const AppIcon = Schema.Literals([
	"Default",
	"Gold",
	"GoldOnyx",
	"Chrome",
	"ChromeOnyx",
	"RoseGold",
	"Pearl",
	"Holo",
	"Obsidian",
	"Glass",
	"Midnight",
	"Ember",
	"Forest",
])
export type AppIcon = typeof AppIcon.Type

/** The app icons in the order Settings shows them, with their names. */
export const APP_ICONS: ReadonlyArray<{ readonly id: AppIcon; readonly name: string }> = [
	{ id: "Default", name: "Bark" },
	{ id: "Gold", name: "Gold" },
	{ id: "GoldOnyx", name: "Gold Onyx" },
	{ id: "Chrome", name: "Chrome" },
	{ id: "ChromeOnyx", name: "Chrome Onyx" },
	{ id: "RoseGold", name: "Rose Gold" },
	{ id: "Pearl", name: "Pearl" },
	{ id: "Holo", name: "Holo" },
	{ id: "Obsidian", name: "Obsidian" },
	{ id: "Glass", name: "Glass" },
	{ id: "Midnight", name: "Midnight" },
	{ id: "Ember", name: "Ember" },
	{ id: "Forest", name: "Forest" },
]

/**
 * How Bark becomes the default browser. `Direct`: it asks and the system switches, macOS after asking the
 * user to confirm. `Settings`: Windows lets no app make itself the default, so Bark opens Settings ▸
 * Default apps at its own page, where the user picks it for web links.
 */
export const DefaultBrowserRoute = Schema.Literals(["Direct", "Settings"])
export type DefaultBrowserRoute = typeof DefaultBrowserRoute.Type

export const BrowserState = Schema.Struct({
	/** Every profile, in the order they sit side by side in the sidebar. */
	profiles: Schema.Array(Profile),
	/** The profile on screen; `tabs`, `activeTabId`, `extensions` and `site` are all its. */
	activeProfileId: ProfileId,
	tabs: Schema.Array(Tab),
	activeTabId: Schema.NullOr(TabId),
	mods: Schema.Array(ModView),
	extensions: Schema.Array(Extension),
	/** The extension Settings is installing, or the last one it could not, or `null`. */
	extensionInstall: Schema.NullOr(ExtensionInstall),
	/** Whether the sidebar is docked. A hover reveal leaves this false and the page at full width. */
	sidebarVisible: Schema.Boolean,
	sidebarSide: SidebarSide,
	sidebarAutoHide: Schema.Boolean,
	sidebarDelay: Schema.Int,
	/** Only the temporary panel above the page. Never saved as a docked sidebar. */
	sidebarFloating: Schema.Boolean,
	/** The sidebar's width in CSS pixels, between `SIDEBAR_MIN_WIDTH` and `SIDEBAR_MAX_WIDTH`. */
	sidebarWidth: Schema.Int,
	/** Where navigation and the address are: the sidebar's top, as Arc's, or a bar on the page, as Dia's. */
	addressBar: AddressBarPlace,
	/** What floats over the page: the command palette or the site controls, or `null` for neither. */
	overlay: Schema.NullOr(Overlay),
	/** The active tab's site, for the site controls, or `null` when no tab is open. */
	site: Schema.NullOr(Site),
	/**
	 * The active tab's first permission request waiting for an answer, or `null`. The shell opens the
	 * `PermissionPrompt` overlay for it when nothing else is over the page.
	 */
	prompt: Schema.NullOr(PermissionPrompt),
	/**
	 * The shown tab's first request to sign in waiting for an answer, or `null`. The shell opens the
	 * `SignIn` overlay for it, before any permission prompt: the page shows nothing until it is answered.
	 */
	signIn: Schema.NullOr(SignInPrompt),
	supportsExtensions: Schema.Boolean,
	/** Every theme to choose from: the presets, then the user's own and those imported from Arc. */
	themes: Schema.Array(Theme),
	/** The theme the window shows: the active profile's, one of `themes`. */
	themeId: ThemeId,
	/** The system's appearance, which picks an `Adaptive` theme's backdrop. */
	appearance: Scheme,
	/** How far the import from Arc is while its sheet is open, or `null` while it is not. */
	arcImport: Schema.NullOr(ArcImport),
	/**
	 * How far the import from Chrome and its kind (`chromium.ts`) is while its sheet or the onboarding is
	 * open, or `null` while neither is.
	 */
	chromiumImport: Schema.NullOr(ChromiumImport),
	/** What was downloaded, newest first: the bucket at the sidebar's foot. */
	downloads: Schema.Array(Download),
	/** Every tab group of every profile; a group only has tabs of one profile. */
	groups: Schema.Array(TabGroup),
	/** Every profile's live folders (`live-folders.ts`), drawn above its Pinned tabs. */
	liveFolders: Schema.Array(LiveFolder),
	/** The active profile's Archive (`archive.ts`). */
	archive: Archive,
	/** How many of the active profile's closed tabs ⇧⌘T can bring back (`ReopenClosedTab`). */
	closedTabs: Schema.Int,
	/** Every profile's Pinned folders, each before what it holds (`folders.ts`). */
	folders: Schema.Array(PinnedFolder),
	/** The folder whose name the sidebar is editing: a new one, or one chosen to rename. */
	renamingFolder: Schema.NullOr(FolderId),
	/** The Favorite or Pinned tab whose name the sidebar is editing (Rename Tab…), or `null`. */
	renamingTab: Schema.NullOr(TabId),
	/**
	 * Every profile's splits. The active tab's split, if it is in one, is what the page shows, and the
	 * active tab is its focused pane.
	 */
	splits: Schema.Array(Split),
	agent: AgentState,
	/**
	 * The sidebar's media players, front first: each tab off screen with media playing or paused, stacked
	 * when there are several. Empty while there are none.
	 */
	nowPlaying: Schema.Array(NowPlaying),
	/** The page in Peek while `overlay` is `Peek`, or `null`. */
	peek: Schema.NullOr(Peek),
	/** The browser's own menu that is open (`menu.ts`), drawn in the overlay's view, or `null`. */
	menu: Schema.NullOr(OpenMenu),
	/** The open Little Arc windows, each with a toolbar that draws its own from this. */
	littleArcs: Schema.Array(LittleArc),
	/** Whether Bark is the system's default browser, which Make Default Browser offers to change. */
	defaultBrowser: Schema.Boolean,
	/** How Make Default Browser goes on this system: see `DefaultBrowserRoute`. */
	defaultBrowserRoute: DefaultBrowserRoute,
	/** Bark's version and how its update is going (`updates.ts`). */
	update: UpdateState,
	/**
	 * Whether the user lets Bark send anonymous usage events (`telemetry.ts` in the shell). Never before they
	 * have chosen (`usageAsked`).
	 */
	usageSharing: Schema.Boolean,
	/** Whether the user has chosen whether to share usage, on the onboarding's welcome or in Settings. */
	usageAsked: Schema.Boolean,
	/**
	 * The toast over the bottom of the page, or `null`. It is only set while the overlay's view is fitted
	 * to it (`toastBounds` in the shell), so an overlay that covers the window takes its place.
	 */
	toast: Schema.NullOr(Toast),
	/**
	 * Who draws the window's buttons. `System`: the system, as macOS's traffic lights. `FullScreen`: in
	 * macOS full screen the system's own only show with the menu bar, so the sidebar puts close, minimize
	 * and zoom where they were. `Windows`: off macOS the sidebar's top row draws minimize, maximize and
	 * close, where the traffic lights would be, rather than the system's over the page's top right.
	 * `Hidden`: off macOS, the user turned them off (Settings ▸ General ▸ Show window buttons), as a tiling
	 * window manager's keys move, resize and close the window; nothing is drawn in their place.
	 */
	windowButtons: WindowButtons,
	/** How solid the window's backdrop is, from `MIN_WINDOW_OPACITY` to 1 (Settings ▸ Appearance). */
	windowOpacity: Schema.Finite,
	/** Whether a backdrop less than solid shows the desktop through it yet. */
	windowTranslucency: WindowTranslucency,
	/** Whether ⌘Q asks before Bark quits (Settings ▸ General), as Arc and Dia do. */
	confirmQuit: Schema.Boolean,
	/** Where the address field searches what is not an address (Settings ▸ General). */
	searchEngine: SearchEngine,
	/** Bark's icon in the Dock, on macOS (Settings ▸ Appearance). */
	appIcon: AppIcon,
})
export type BrowserState = typeof BrowserState.Type

/** How the command palette is open, or `null` while it is not. */
export const paletteModeOf = (state: BrowserState): PaletteMode | null =>
	state.overlay?._tag === "Palette" ? state.overlay.mode : null

/**
 * The window's buttons the sidebar draws: close, minimize and zoom, which leaves full screen on macOS and
 * maximizes or restores the window elsewhere.
 */
export const WindowButton = Schema.Literals(["Close", "Minimize", "Zoom"])
export type WindowButton = typeof WindowButton.Type

/**
 * The app menu's menus, in its order, as the unified top bar shows them off macOS, where the system draws
 * no menu bar: macOS's own menu bar, less the Bark menu, whose items are in File and Help there.
 */
export const APP_MENUS = [
	"File",
	"Edit",
	"View",
	"Profiles",
	"Tabs",
	"Archive",
	"Extensions",
	"Window",
	"Help",
] as const
export const AppMenu = Schema.Literals(APP_MENUS)
export type AppMenu = typeof AppMenu.Type

/** The trackpad's haptic patterns, as macOS names them: a snap into place, a step, or a plain tap. */
export const HapticPattern = Schema.Literals(["Alignment", "LevelChange", "Generic"])
export type HapticPattern = typeof HapticPattern.Type
