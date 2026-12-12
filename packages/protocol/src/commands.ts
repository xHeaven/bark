/** `ShellCommand`, what the UI sends the shell. */
import { Schema } from "effect"
import { ActionId } from "./actions.ts"
import { SearchEngine } from "./address.ts"
import { ArchiveAfter, ArchivedTabId } from "./archive.ts"
import { ThemeMode } from "./color.ts"
import { ProfileIcon, ProfileId } from "./profile.ts"
import { ArcSelection } from "./arc.ts"
import { ChromiumSelection } from "./chromium.ts"
import { BoostChange, BoostId } from "./boost.ts"
import { DownloadId } from "./downloads.ts"
import { LittleArcId, LittleArcNavigation } from "./links.ts"
import { FolderId } from "./folders.ts"
import { AddressBarPlace, SidebarSide } from "./sidebar.ts"
import { MOD_STATE_LIMIT } from "./mod-state.ts"
import { ModManifest, ModSurface } from "./mod.ts"
import { LiveFolderId } from "./live-folders.ts"
import { MediaAction } from "./media.ts"
import { MenuId } from "./menu.ts"
import {
	Credentials,
	PaletteMode,
	PermissionSetting,
	PromptAnswer,
	PromptId,
	Rect,
	SignInId,
	SitePermission,
	ZoomDirection,
} from "./site.ts"
import { BrowsingData } from "./browsing-data.ts"
import { FeedbackKind } from "./feedback.ts"
import { Backdrop, ThemeId } from "./theme.ts"
import { SplitId, SplitSide } from "./split.ts"
import { TabId } from "./tab-id.ts"
import { TabZone, GroupId } from "./tab.ts"
import { AppIcon, WindowButton, AppMenu, HapticPattern } from "./state.ts"

export const ShellCommand = Schema.TaggedUnion({
	OpenTab: { input: Schema.String },
	/** Selects the tab, and its profile when that is not the active one. */
	SelectTab: { id: TabId },
	CloseTab: { id: TabId },
	/** Takes the tab away for good, a Favorite or Pinned one too, as Arc's minus on a closed Pinned tab does. */
	RemoveTab: { id: TabId },
	/** Loads the tab's page again: Try Again on a page that could not load, or Reload on one that crashed. */
	ReloadTab: { id: TabId },
	NavigateTab: { id: TabId, input: Schema.String },
	/** Puts the tab in `zone` before the tab now at `index` in it, or at its end. */
	MoveTab: { id: TabId, zone: TabZone, index: Schema.Int },
	/**
	 * Pins the tab, or moves it within Pinned, into `folder` (the top for `null`) before the child now at
	 * `index` there, tabs and folders counted together and the tab itself not counted.
	 */
	MovePinnedTab: { id: TabId, folder: Schema.NullOr(FolderId), index: Schema.Int },
	/** Moves the folder, with what it holds, as `MovePinnedTab` moves a tab. Never into itself. */
	MoveFolder: { id: FolderId, parent: Schema.NullOr(FolderId), index: Schema.Int },
	/**
	 * Makes a folder where the Pinned tab `at` is, holding it and then `add`, as dropping one tab on
	 * another does in Arc. The sidebar then edits its name.
	 */
	CreateFolder: { at: TabId, add: TabId },
	/** Shows only the folder's header, or what it holds again. */
	ToggleFolderCollapsed: { id: FolderId },
	/** Names the folder and stops editing its name; a name that is only spaces leaves it as it was. */
	RenameFolder: { id: FolderId, name: Schema.String },
	/** Opens the folder's menu (rename, new folder in it, remove) at `x`, `y`, where it was right-clicked. */
	ShowFolderMenu: { id: FolderId, x: Schema.Int, y: Schema.Int },
	/** Starts editing the folder's name in the sidebar, as Rename Folder… in its menu does. */
	EditFolderName: { id: FolderId },
	/**
	 * Gives the Favorite or Pinned tab a name, shown in place of its page's title, and stops editing it. A
	 * name that is only spaces takes the given one away again.
	 */
	RenameTab: { id: TabId, name: Schema.String },
	/** Starts editing the Favorite or Pinned tab's name in the sidebar, as Rename Tab… in its menu does. */
	EditTabName: { id: TabId },
	/** Runs one of the browser's actions (`actions.ts`), on the active tab when it needs one. */
	RunAction: { id: ActionId },
	OpenPalette: { mode: PaletteMode },
	/** Opens the site controls under the button at `anchor`, or closes them when they are open. */
	OpenSiteControls: { anchor: Rect },
	/**
	 * Searches the active tab for `text` while the find bar is open, and selects the match after the
	 * selected one (`forward`) or before it. The same text again steps to the next match; new text starts
	 * a new search. Empty text clears the highlights.
	 */
	FindInPage: { text: Schema.String, forward: Schema.Boolean },
	/** Closes the palette or the site controls. The page has the keyboard again while they animate away. */
	CloseOverlay: {},
	/**
	 * The overlay's view has finished animating the closed overlay away, so the shell can take the view
	 * off the page. Until then the view stays over the page, showing the exit.
	 */
	FinishedOverlayExit: {},
	/**
	 * The intro's cover is drawn and its animation has begun. At launch the window waits for this to
	 * show, so the browser is not seen before the cover is over it.
	 */
	StartedIntro: {},
	/** Opens the macOS share sheet for the active tab's URL at `x`, `y` in the window. */
	ShareSite: { x: Schema.Int, y: Schema.Int },
	/** Copies a picture of the active tab to the clipboard and saves it to Downloads. */
	CaptureSite: {},
	/**
	 * Sends what the feedback sheet holds (`feedback.ts`). A bug report takes a picture of the active tab
	 * when `screenshot` is ticked, and says what Bark runs on when `diagnostics` is; an idea has neither.
	 */
	SubmitFeedback: {
		kind: FeedbackKind,
		title: Schema.String,
		details: Schema.String,
		screenshot: Schema.Boolean,
		diagnostics: Schema.Boolean,
	},
	/** Allows, blocks or forgets `permission` for the active tab's origin. */
	SetSitePermission: { permission: SitePermission, setting: PermissionSetting },
	/** Answers the permission prompt `id`; the shell drops an answer to a request that is gone. */
	AnswerPermissionPrompt: { id: PromptId, answer: PromptAnswer },
	/** Answers the sign-in request `id` with what was typed, or cancels it with `null`. */
	AnswerSignIn: { id: SignInId, credentials: Schema.NullOr(Credentials) },
	ToggleSiteMuted: {},
	/** Mutes the tab, or lets it be heard again: its row's speaker, and the media player's. */
	ToggleTabMuted: { id: TabId },
	/** One of the media player's buttons, for the tab it shows. */
	ControlMedia: { id: TabId, action: MediaAction },
	/** The media player's close button: pauses the tab's media and hides the player until it plays again. */
	DismissMedia: { id: TabId },
	ZoomSite: { direction: ZoomDirection },
	/** Makes a boost for the active tab's site, which changes nothing until it is edited. */
	CreateBoost: {},
	/**
	 * Changes the fields `change` gives of the boost, on the boost as the shell has it now, so a change
	 * made meanwhile elsewhere is kept. The pages of its site change at once.
	 */
	ChangeBoost: { id: BoostId, change: BoostChange },
	DeleteBoost: { id: BoostId },
	/**
	 * Closes the site controls and lets the user pick elements on the active tab to hide for good, one
	 * after another until Escape. The first zap on a site without a boost makes one.
	 */
	ZapElements: {},
	/** Shows the extension's button in the address bar, or takes it out. */
	ActivateExtension: {
		profile: ProfileId,
		id: Schema.String,
		anchor: Rect,
		alignment: Schema.Literals(["bottom right", "bottom left"]),
		menu: Schema.Boolean,
	},
	ToggleExtensionPinned: { id: Schema.String },
	/** Installs the extension with this Chrome Web Store id in the active profile (`extensionInstall`). */
	InstallExtension: { id: Schema.String },
	/** Removes the extension from the active profile. */
	UninstallExtension: { id: Schema.String },
	/** The user pressed the sidebar's edge; `EndSidebarResize` follows when they let go. */
	BeginSidebarResize: {},
	/** The sidebar's edge moved to `width`; the shell clamps it. */
	ResizeSidebar: { width: Schema.Int },
	EndSidebarResize: {},
	SetSidebarSide: { side: SidebarSide },
	SetSidebarAutoHide: { enabled: Schema.Boolean },
	SetSidebarDelay: { ms: Schema.Int },
	HoverSidebar: { inside: Schema.Boolean },
	/** Makes the profile the active one: the sidebar swiped or its dot was clicked. */
	SelectProfile: { id: ProfileId },
	/** Opens the profile's native menu (icon, colour, delete) at `x`, `y`, where it was right-clicked. */
	ShowProfileMenu: { id: ProfileId, x: Schema.Int, y: Schema.Int },
	/** Opens the profile's name and icon editor by `x`, `y`: its icon, or its name at the top of its pane. */
	EditProfile: { id: ProfileId, x: Schema.Int, y: Schema.Int },
	/** Renames the profile; a name that is only spaces leaves it as it was. */
	RenameProfile: { id: ProfileId, name: Schema.String },
	/** Gives the profile `icon`; the profile editor stays open to try another. */
	SetProfileIcon: { id: ProfileId, icon: ProfileIcon },
	/**
	 * Opens the bottom bar's plus menu (new tab, new profile, theme, import) above the plus at `anchor`,
	 * or closes it when it is open. An action run from it closes it.
	 */
	ShowNewMenu: { anchor: Rect },
	/** Opens the tab's menu at `x`, `y`, where it was right-clicked. */
	ShowTabMenu: { id: TabId, x: Schema.Int, y: Schema.Int },
	/** Opens the rest of the active tab's site controls (site data, actual size) as a menu at `x`, `y`. */
	ShowSiteMenu: { x: Schema.Int, y: Schema.Int },
	SelectTheme: { id: ThemeId },
	/**
	 * Replaces the backdrop the active theme shows in the current appearance. A preset is never changed:
	 * the shell saves an edited copy and makes it the active theme, so the next edit goes to the copy.
	 */
	EditTheme: { backdrop: Backdrop },
	/** Taps the trackpad, as the theme editor's dials do at each step they turn past. */
	PlayHaptic: { pattern: HapticPattern },
	/** Makes the active theme always light, always dark, or follow the system (`Auto`). */
	SetThemeMode: { mode: ThemeMode },
	DeleteTheme: { id: ThemeId },
	/** Opens the sheet that imports from Arc, which starts reading Arc's sidebar. */
	OpenArcImport: {},
	/** Brings what the user chose over from Arc: the sheet then shows `ArcImport.Done`. */
	ImportFromArc: { selection: ArcSelection },
	/** Opens the sheet that imports from Chrome and its kind, which starts looking for them. */
	OpenChromiumImport: {},
	/** Brings the chosen profile's bookmarks and history over: the sheet then shows `ChromiumImport.Done`. */
	ImportFromChromium: { selection: ChromiumSelection },
	/**
	 * Peeks at the downloads (`expanded: false`) or shows them all. Asked to show them all while they
	 * already are, it closes them. A peek never takes the keyboard from the page.
	 */
	OpenDownloads: { anchor: Schema.NullOr(Rect), expanded: Schema.Boolean },
	/** Opens the downloaded file in its app, and closes the downloads. */
	OpenDownload: { id: DownloadId },
	/** Shows the downloaded file in the Finder. */
	RevealDownload: { id: DownloadId },
	CancelDownload: { id: DownloadId },
	/** Downloads a cancelled or interrupted download again, in the profile it came in, in its place. */
	RetryDownload: { id: DownloadId },
	/** Starts dragging the downloaded file out of the window, to the Finder or another app. */
	DragDownload: { id: DownloadId },
	/** Opens the download's native context menu at the pointer. */
	ShowDownloadMenu: { id: DownloadId },
	OpenDownloadsFolder: {},
	/** Disconnects every agent driving the browser; agent control stays on for the next one. */
	StopAgents: {},
	/** Shows only the group's header, or its tabs again. */
	ToggleGroupCollapsed: { id: GroupId },
	/** Closes every tab in the group, and with them the group. */
	CloseGroup: { id: GroupId },
	/** Bark mods belong to the profile where the user reviewed them. */
	SaveMod: { profile: ProfileId, manifest: ModManifest },
	OpenModCommand: { profile: ProfileId, id: Schema.String, command: Schema.String, detach: Schema.Boolean },
	BackModCommand: {},
	SetModState: {
		profile: ProfileId,
		id: Schema.String,
		instance: Schema.String,
		value: Schema.String.check(Schema.isBetweenLength(1, MOD_STATE_LIMIT)),
	},
	SetModSurface: { profile: ProfileId, id: Schema.String, surface: ModSurface, visible: Schema.Boolean },
	SetModEnabled: { profile: ProfileId, id: Schema.String, enabled: Schema.Boolean },
	RemoveMod: { profile: ProfileId, id: Schema.String },
	UseModProvider: { profile: ProfileId, id: Schema.String, action: Schema.Literals(["Install", "Open"]) },
	RefreshMod: { profile: ProfileId, id: Schema.String },
	OpenModLink: { profile: ProfileId, id: Schema.String, url: Schema.String },
	/** Shows only the live folder's header, or its items again. */
	ToggleLiveFolderCollapsed: { id: LiveFolderId },
	/** Opens one of the live folder's items: the tab already on it, or a new one. */
	OpenLiveFolderItem: { id: LiveFolderId, url: Schema.String },
	/** The folder's key: looks for a GitHub sign-in again, and says how to sign in when there is none. */
	ConnectLiveFolder: { id: LiveFolderId },
	/** Opens the live folder's menu (refresh, remove) at `x`, `y`, where it was right-clicked. */
	ShowLiveFolderMenu: { id: LiveFolderId, x: Schema.Int, y: Schema.Int },
	/** Runs the item `item` of the open menu `menu` (`BrowserState.menu`), which closes it. */
	ChooseMenuItem: { menu: MenuId, item: Schema.Int },
	/** Closes the open menu `menu` without choosing: Escape, a press outside it, or the window losing focus. */
	DismissMenu: { menu: MenuId },
	/** Opens the archived tab again as a Today tab, selected, and takes it out of the Archive. */
	RestoreArchivedTab: { id: ArchivedTabId },
	/** Takes the tab out of the Archive for good. */
	ForgetArchivedTab: { id: ArchivedTabId },
	/** Sets how long the active profile's Today tabs may go unseen before they are archived. */
	SetArchiveAfter: { after: ArchiveAfter },
	/** Keeps the page in Peek as a Today tab, selected, and closes Peek. */
	OpenPeekInTab: {},
	/** Goes back, forward or reloads in a Little Arc window. */
	NavigateLittleArc: { id: LittleArcId, navigation: LittleArcNavigation },
	CopyLittleArcUrl: { id: LittleArcId },
	/** Moves a Little Arc's page into the main window as a Today tab, selected, and closes the Little Arc. */
	OpenLittleArcInWindow: { id: LittleArcId },
	/**
	 * A tab started being dragged in the sidebar: while it is, the page takes it at its edges to show it
	 * in Split View beside what is there (`Overlay.SplitDrop`).
	 */
	BeganTabDrag: { id: TabId },
	/** The drag ended, dropped or not; the page's edges stop taking it. */
	EndedTabDrag: {},
	/**
	 * Shows the tab in Split View with the active tab, at the page's `side`: joining the active tab's split,
	 * or making one with it. The tab leaves any split it was in, and is focused.
	 */
	SplitWithTab: { id: TabId, side: SplitSide },
	/** Opens the typed address or search in a new tab at the right of the active tab's split, or a new split. */
	SplitWithNewTab: { input: Schema.String },
	/** Gives the split's panes these shares of its width; the shell scales them to add up to 1. */
	ResizeSplit: { id: SplitId, sizes: Schema.Array(Schema.Finite) },
	/** One of the window's buttons the sidebar draws in full screen was pressed. */
	PressWindowButton: { button: WindowButton },
	/**
	 * Off macOS, opens the app menu's `menu` from the unified top bar, or every menu (each as a submenu)
	 * when `menu` is `null`, with its top left at `x`, `y` in the window.
	 */
	ShowAppMenu: { menu: Schema.NullOr(AppMenu), x: Schema.Int, y: Schema.Int },
	/**
	 * The user's choice to share anonymous usage or not, on the onboarding's welcome or in Settings ▸
	 * Privacy. Nothing is sent before the first one.
	 */
	SetUsageSharing: { enabled: Schema.Boolean },
	/** Opens the privacy policy (`PRIVACY_URL`) in a Little Arc, over whatever is in front. */
	ShowPrivacyPolicy: {},
	/** Moves navigation and the address to `place` (`Unified` is ignored on macOS). */
	SetAddressBar: { place: AddressBarPlace },
	/** Makes the window's backdrop this solid; the shell clamps it (`clampWindowOpacity`). */
	SetWindowOpacity: { opacity: Schema.Finite },
	/** Whether ⌘Q asks before Bark quits. */
	SetConfirmQuit: { confirm: Schema.Boolean },
	/** Off macOS, whether the sidebar draws the window's minimize, maximize and close. */
	SetWindowButtonsShown: { shown: Schema.Boolean },
	/** Searches with `engine` from now on; a `Custom` one that is not a search template is ignored. */
	SetSearchEngine: { engine: SearchEngine },
	/** On macOS, shows `icon` in the Dock from now on, and at every launch. */
	SetAppIcon: { icon: AppIcon },
	/**
	 * Forgets what the active profile kept of browsing, as Settings ▸ Privacy chose it and confirmed: the
	 * history and downloads list from `range`, and cookies with site data, and the cache, entirely.
	 */
	ClearBrowsingData: { data: BrowsingData },
})
export type ShellCommand = typeof ShellCommand.Type

/** What Bark shares and keeps, on its site; the onboarding's welcome and Settings ▸ Privacy link to it. */
export const PRIVACY_URL = "https://barkbrowser.com/privacy"
