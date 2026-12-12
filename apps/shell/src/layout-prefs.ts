/**
 * What the user chose about the window's layout and its settings, kept across launches in `layout.json`
 * (`saved.ts`): the sidebar's width and whether it shows, where the address bar is, how solid the window
 * is, whether ⌘Q asks, where the address field searches, whether the drawn window buttons show, and the
 * Dock's icon.
 */
import {
	type AddressBarPlace,
	type SidebarSide,
	type AppIcon,
	isSearchTemplate,
	type SearchEngine,
} from "@bark/protocol"

export interface LayoutPrefs {
	readonly sidebarWidth: number
	readonly sidebarVisible: boolean
	readonly sidebarSide: SidebarSide
	readonly sidebarAutoHide: boolean
	readonly sidebarDelay: number
	readonly addressBar: AddressBarPlace
	/** How solid the window's backdrop is (Settings ▸ Appearance); below 1 the desktop shows through. */
	readonly windowOpacity: number
	/** Whether ⌘Q asks before quitting (Settings ▸ General). */
	readonly confirmQuit: boolean
	/** Where the address field searches what is not an address (Settings ▸ General). */
	readonly searchEngine: SearchEngine
	/**
	 * Whether the UI shows the buttons it draws (Settings ▸ General), which a tiling window manager's user
	 * does without: its keys move, resize and close the window.
	 */
	readonly windowButtonsShown: boolean
	/** Bark's icon in the Dock, on macOS (Settings ▸ Appearance). */
	readonly appIcon: AppIcon
}

/** Whether two search engines search in the same place. */
const sameSearchEngine = (a: SearchEngine, b: SearchEngine) =>
	a._tag === "Custom" ? b._tag === "Custom" && a.template === b.template : a._tag === b._tag

/** The search engine as it is kept: a custom one trimmed, and `undefined` for one that cannot search. */
export const keptSearchEngine = (engine: SearchEngine): SearchEngine | undefined => {
	if (engine._tag !== "Custom") return engine
	if (!isSearchTemplate(engine.template)) return undefined
	return { _tag: "Custom", template: engine.template.trim() }
}

const same = (a: LayoutPrefs, b: LayoutPrefs) =>
	a.sidebarWidth === b.sidebarWidth &&
	a.sidebarVisible === b.sidebarVisible &&
	a.sidebarSide === b.sidebarSide &&
	a.sidebarAutoHide === b.sidebarAutoHide &&
	a.sidebarDelay === b.sidebarDelay &&
	a.addressBar === b.addressBar &&
	a.windowOpacity === b.windowOpacity &&
	a.confirmQuit === b.confirmQuit &&
	sameSearchEngine(a.searchEngine, b.searchEngine) &&
	a.windowButtonsShown === b.windowButtonsShown &&
	a.appIcon === b.appIcon

/** The prefs with `patch` applied, or `undefined` when it changes none of them. */
export const changedLayout = (prefs: LayoutPrefs, patch: Partial<LayoutPrefs>): LayoutPrefs | undefined => {
	const next = { ...prefs, ...patch }
	return same(prefs, next) ? undefined : next
}
