/**
 * What Bark tells Maple about how it is used (`telemetry.ts`), decided here so it can be read in one place
 * and tested. An event names a feature and carries only Bark's own words for what was chosen (a zone, a
 * theme mode, a permission): never a page's address or title, a profile's or folder's name, an
 * extension's id or anything typed.
 *
 * The proxy forwards only the events and attributes it knows (`apps/events/src/bark.ts`): a new event or
 * attribute is named there too, and the Worker deployed, or Maple never sees it.
 */
import type { ActionId, BrowserState, ShellCommand, TabZone } from "@bark/protocol"
import { Match, Option, Schema } from "effect"

/** One product event: its name and its attributes, every one a fixed word or a count. */
export interface Usage {
	readonly name: string
	readonly attributes: Readonly<Record<string, string | number | boolean>>
}

/**
 * Which of the UI's commands are worth counting. Selecting, closing and moving tabs, resizing and
 * dragging come many times a minute and say little; what is counted is a feature being used. The record
 * names every command, so a new one has to be decided on.
 */
const COUNTED = {
	OpenTab: true,
	SelectTab: false,
	CloseTab: false,
	RemoveTab: true,
	ReloadTab: false,
	NavigateTab: false,
	MoveTab: true,
	MovePinnedTab: false,
	MoveFolder: false,
	CreateFolder: true,
	ToggleFolderCollapsed: false,
	RenameFolder: false,
	ShowFolderMenu: false,
	EditFolderName: false,
	RenameTab: false,
	EditTabName: false,
	// Counted as `action_used` (`actionUsage`), with the menu's.
	RunAction: false,
	OpenPalette: true,
	OpenSiteControls: true,
	FindInPage: false,
	CloseOverlay: false,
	FinishedOverlayExit: false,
	StartedIntro: true,
	ShareSite: true,
	CaptureSite: true,
	SubmitFeedback: true,
	SetSitePermission: true,
	AnswerPermissionPrompt: true,
	AnswerSignIn: false,
	ToggleSiteMuted: true,
	ToggleTabMuted: true,
	ControlMedia: true,
	DismissMedia: false,
	ZoomSite: true,
	CreateBoost: true,
	ChangeBoost: false,
	DeleteBoost: true,
	ZapElements: true,
	ActivateExtension: false,
	ToggleExtensionPinned: true,
	InstallExtension: true,
	UninstallExtension: true,
	BeginSidebarResize: false,
	ResizeSidebar: false,
	EndSidebarResize: true,
	SetSidebarSide: false,
	SetSidebarAutoHide: false,
	SetSidebarDelay: false,
	HoverSidebar: false,
	SelectProfile: true,
	ShowProfileMenu: false,
	EditProfile: true,
	RenameProfile: false,
	SetProfileIcon: true,
	ShowNewMenu: true,
	ShowTabMenu: true,
	ShowSiteMenu: true,
	SelectTheme: true,
	// Many times a second while the editor is dragged.
	EditTheme: false,
	PlayHaptic: false,
	SetThemeMode: true,
	DeleteTheme: true,
	OpenArcImport: true,
	ImportFromArc: true,
	OpenChromiumImport: true,
	ImportFromChromium: true,
	OpenDownloads: true,
	OpenDownload: true,
	RevealDownload: true,
	CancelDownload: true,
	RetryDownload: true,
	DragDownload: true,
	ShowDownloadMenu: false,
	OpenDownloadsFolder: true,
	StopAgents: true,
	ToggleGroupCollapsed: false,
	CloseGroup: true,
	SaveMod: false,
	OpenModCommand: false,
	BackModCommand: false,
	SetModState: false,
	SetModSurface: false,
	SetModEnabled: false,
	RemoveMod: false,
	UseModProvider: false,
	RefreshMod: false,
	OpenModLink: false,
	ToggleLiveFolderCollapsed: false,
	OpenLiveFolderItem: true,
	ConnectLiveFolder: true,
	ShowLiveFolderMenu: false,
	ChooseMenuItem: false,
	DismissMenu: false,
	RestoreArchivedTab: true,
	ForgetArchivedTab: true,
	SetArchiveAfter: true,
	OpenPeekInTab: true,
	NavigateLittleArc: false,
	CopyLittleArcUrl: true,
	OpenLittleArcInWindow: true,
	BeganTabDrag: false,
	EndedTabDrag: false,
	SplitWithTab: true,
	SplitWithNewTab: true,
	ResizeSplit: false,
	PressWindowButton: false,
	ShowAppMenu: true,
	SetUsageSharing: false,
	ShowPrivacyPolicy: false,
	SetAddressBar: true,
	// Sent at each step of the slider as it is dragged.
	SetWindowOpacity: false,
	SetConfirmQuit: true,
	SetWindowButtonsShown: true,
	SetSearchEngine: true,
	SetAppIcon: true,
	ClearBrowsingData: true,
} satisfies Record<ShellCommand["_tag"], boolean>

/** The fixed words a command carries that say what was chosen; nothing the user typed or a page's. */
const commandDetail = Match.type<ShellCommand>().pipe(
	Match.tag("MoveTab", ({ zone }) => ({ zone })),
	Match.tag("OpenPalette", ({ mode }) => ({ mode })),
	Match.tag("SetSitePermission", ({ permission, setting }) => ({ permission, setting })),
	Match.tag("AnswerPermissionPrompt", ({ answer }) => ({ answer })),
	Match.tag("ControlMedia", ({ action }) => ({ action })),
	Match.tag("ZoomSite", ({ direction }) => ({ direction })),
	Match.tag("SetThemeMode", ({ mode }) => ({ mode })),
	Match.tag("SetArchiveAfter", ({ after }) => ({ after })),
	Match.tag("SplitWithTab", ({ side }) => ({ side })),
	// The engine's name only: a custom one's template is the user's own.
	Match.tag("SetSearchEngine", ({ engine }) => ({ engine: engine._tag })),
	Match.tag("ClearBrowsingData", ({ data }) => ({ range: data.range })),
	Match.tag("SetAppIcon", ({ icon }) => ({ icon })),
	Match.tag("ShowAppMenu", ({ menu }) => ({ menu: menu ?? "All" })),
	Match.orElse(() => ({})),
)

/** The event for a command the UI sent, or nothing for one not worth counting. */
export const commandUsage = (command: ShellCommand): Option.Option<Usage> =>
	COUNTED[command._tag]
		? Option.some({
				name: "command_used",
				attributes: { command: command._tag, ...commandDetail(command) },
			})
		: Option.none()

/** Where an action was asked for: the app menu or its shortcut, or the sidebar and the palette. */
export const ActionSource = Schema.Literals(["Menu", "Ui"])
export type ActionSource = typeof ActionSource.Type

/** The event for one of the browser's actions the user ran. */
export const actionUsage = (action: ActionId, from: ActionSource): Usage => ({
	name: "action_used",
	attributes: { action, from },
})

/** A name the engine gives, as one of the words an event carries: letters, digits, `.`, `+`, `-` and `_`. */
const word = (name: string) => name.replace(/[^\w.+-]+/g, "_").slice(0, 64)

/**
 * The event for one of Bark's processes going without being asked to (a renderer, the GPU process, a
 * utility), which shows Bark crashing where nothing else would: which kind of process, and why
 * (`crashed`, `oom`, `killed`…). Never which page it was showing.
 */
export const processGoneUsage = (process: string, reason: string): Usage => ({
	name: "process_gone",
	attributes: { process: word(process), reason: word(reason) },
})

/** What the browser is like as it opens: how much is in it and how it is set up, in counts and words. */
export const launchUsage = (state: BrowserState): Usage => {
	const inZone = (zone: TabZone) => state.tabs.filter((tab) => tab.zone === zone).length
	return {
		name: "app_launched",
		attributes: {
			profiles: state.profiles.length,
			favorites: inZone("Favorite"),
			pinned: inZone("Pinned"),
			today: inZone("Today"),
			folders: state.folders.length,
			live_folders: state.liveFolders.length,
			extensions: state.extensions.length,
			themes: state.themes.length,
			address_bar: state.addressBar,
			sidebar_visible: state.sidebarVisible,
			default_browser: state.defaultBrowser,
			agent_control: state.agent.enabled,
		},
	}
}
