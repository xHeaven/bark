/**
 * The browser UI's root component as its parts see it (`App.ts`): its messages, its Model, its definition
 * and the `h` its views take, and the elements its Commands find by ref.
 */
import {
	AppMenu,
	BrowserState,
	FolderId,
	GroupId,
	LiveFolderId,
	ProfileId,
	Rect,
	SplitId,
	TabId,
	WindowButton,
} from "@bark/protocol"
import { Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Dragged, DropSlot } from "../pinned.ts"

/** The drag type a Pinned folder carries while it is dragged. */
export const FOLDER_DRAG = "application/x-bark-folder"

export const AppMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	ClickedAddress: {},
	ClickedCopyLink: {},
	CompletedWaitAfterCopy: {},
	ClickedSiteControls: {},
	CompletedMeasureSiteControls: { anchor: Schema.NullOr(Rect) },
	ClickedTab: { id: TabId },
	ExpiredSelecting: {},
	ClickedCloseTab: { id: TabId },
	ClickedRemoveTab: { id: TabId },
	ClickedTabSound: { id: TabId },
	ClickedMediaPlayer: { id: TabId },
	ClickedMediaPlay: { id: TabId },
	ClickedMediaPause: { id: TabId },
	ClickedMediaPrevious: { id: TabId },
	ClickedMediaNext: { id: TabId },
	ClickedMediaSound: { id: TabId },
	ClickedMediaClose: { id: TabId },
	MiddleClickedTab: { id: TabId },
	RightClickedTab: { id: TabId, x: Schema.Finite, y: Schema.Finite },
	ClickedNewTab: {},
	ClickedReopenClosedTab: {},
	ClickedNew: {},
	CompletedMeasureNew: { anchor: Schema.NullOr(Rect) },
	RightClickedProfile: { id: ProfileId, x: Schema.Finite, y: Schema.Finite },
	ClickedProfileName: { id: ProfileId, x: Schema.Finite, y: Schema.Finite },
	SwipedToProfile: { id: ProfileId },
	ClickedClearToday: {},
	ClickedToggleSidebar: {},
	HoveredSidebar: { inside: Schema.Boolean },
	PressedSidebarEdge: {},
	DraggedSidebarEdge: { dx: Schema.Finite },
	ReleasedSidebarEdge: {},
	DoubleClickedSidebarEdge: {},
	ClickedBack: {},
	ClickedForward: {},
	ClickedReload: {},
	ClickedWindowButton: { button: WindowButton },
	/** One of the unified top bar's menus, or its menu button (`null`) while the window is too narrow. */
	ClickedAppMenu: { menu: Schema.NullOr(AppMenu) },
	CompletedMeasureAppMenu: { menu: Schema.NullOr(AppMenu), anchor: Schema.NullOr(Rect) },
	ClickedStopAgents: {},
	ClickedRestartToUpdate: {},
	ClickedGroupHeader: { id: GroupId },
	ClickedCloseGroup: { id: GroupId },
	ClickedModCommand: { profile: ProfileId, id: Schema.String, command: Schema.String },
	ClickedModProvider: {
		profile: ProfileId,
		id: Schema.String,
		action: Schema.Literals(["Install", "Open"]),
	},
	ClickedModRefresh: { profile: ProfileId, id: Schema.String },
	ClickedModLink: { profile: ProfileId, id: Schema.String, url: Schema.String },
	ClickedLiveFolderHeader: { id: LiveFolderId },
	ClickedLiveFolderItem: { id: LiveFolderId, url: Schema.String },
	ClickedLiveFolderKey: { id: LiveFolderId },
	RightClickedLiveFolder: { id: LiveFolderId, x: Schema.Finite, y: Schema.Finite },
	StartedDraggingTab: { id: TabId },
	StartedDraggingFolder: { id: FolderId },
	EndedDragging: {},
	DraggedOver: { slot: DropSlot },
	Dropped: { item: Dragged, slot: DropSlot },
	ClickedFolderHeader: { id: FolderId },
	RightClickedFolder: { id: FolderId, x: Schema.Finite, y: Schema.Finite },
	DoubleClickedFolderName: { id: FolderId },
	TypedFolderName: { value: Schema.String },
	PressedEnterInFolderName: {},
	PressedEscapeInFolderName: {},
	BlurredFolderName: {},
	DoubleClickedTab: { id: TabId },
	TypedTabName: { value: Schema.String },
	PressedEnterInTabName: {},
	PressedEscapeInTabName: {},
	BlurredTabName: {},
	ClickedSpace: {},
	EnteredBucket: {},
	LeftBucket: {},
	CompletedHoverIntent: {},
	ClickedBucket: {},
	ClickedFeedback: {},
	CompletedMeasureBucket: { anchor: Schema.NullOr(Rect), expanded: Schema.Boolean },
	ScrolledTabs: { offScreen: Schema.Array(Schema.String) },
	PressedSplitDivider: { id: SplitId, index: Schema.Int },
	DraggedSplitDivider: { dx: Schema.Finite, room: Schema.Finite },
	ReleasedSplitDivider: {},
	DoubleClickedSplitDivider: { id: SplitId },
	ClickedReloadTab: { id: TabId },
})

export type AppMessage = typeof AppMessage.Type

/** The sliders button, which the site controls' arrow points at. */
export const SiteControlsButton = Html.ref("App.siteControls", "button")

export const NewMenuButton = Html.ref("App.newMenu", "button")

/**
 * The unified top bar's menus, each opened under its own button, and the one button for all of them. A ref
 * is found by its name, so each call for one menu names the same button.
 */
export const appMenuButton = (menu: AppMenu) => Html.ref(`App.appMenu.${menu}`, "button")

export const AllMenusButton = Html.ref("App.appMenu", "button")

/** The Pinned folder's name being typed, which the sidebar edits in place of the name. */
export const FolderNameInput = Html.ref("App.folderName", "input")

/** The Favorite or Pinned tab's name being typed (Rename Tab…), in place of its title. */
export const TabNameInput = Html.ref("App.tabName", "input")

export const AppModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	/** The tab or folder being dragged around the sidebar, which shows the empty zones it could land in. */
	dragging: Schema.NullOr(Dragged),
	/** Where the dragged tab would land, drawn as a line between tabs. */
	dropSlot: Schema.NullOr(DropSlot),
	/** The sidebar's width when its edge was pressed, while the edge is dragged. */
	resizeFrom: Schema.NullOr(Schema.Int),
	/** The split whose divider right of pane `index` is being dragged, and its shares when it was pressed. */
	splitResize: Schema.NullOr(
		Schema.Struct({ id: SplitId, index: Schema.Int, from: Schema.Array(Schema.Finite) }),
	),
	/** Whether the address bar's copy button shows that it just copied. */
	copiedLink: Schema.Boolean,
	/** How many times Reload was clicked: each click draws its arrow anew, so it turns once more. */
	reloads: Schema.Int,
	/** Whether the pointer is on the bucket, which peeks at the downloads once it has rested there. */
	hoveringBucket: Schema.Boolean,
	/**
	 * The active pane's listed tabs well out of view, which don't glide when the arrangement changes
	 * (`TrackOffScreenTabs`). Favorites and tabs not measured yet do.
	 */
	offScreen: Schema.Array(Schema.String),
	/**
	 * The tab just clicked, drawn selected at once rather than a round trip to the shell later, until the
	 * shell's state selects it too (or it is gone).
	 */
	selecting: Schema.NullOr(Schema.Struct({ id: TabId, from: Schema.NullOr(TabId) })),
	/** The folder whose name is being edited here: `BrowserState.renamingFolder` until it is done. */
	renaming: Schema.NullOr(FolderId),
	/** The name typed so far, or `null` while it is the folder's own. */
	folderName: Schema.NullOr(Schema.String),
	/**
	 * The folder whose new name was just sent: until the shell stops naming it in `renamingFolder`, it is
	 * not edited again.
	 */
	renamed: Schema.NullOr(FolderId),
	/** The tab whose name is being edited here: `BrowserState.renamingTab` until it is done. */
	renamingTab: Schema.NullOr(TabId),
	/** The tab's name typed so far, or `null` while it is the tab's own. */
	tabName: Schema.NullOr(Schema.String),
	/** The tab whose new name was just sent: not edited again until the shell stops naming it. */
	renamedTab: Schema.NullOr(TabId),
})

export type AppModel = typeof AppModel.Type

export const AppDef = Html.component({
	name: "App",
	props: Schema.Struct({ floating: Schema.Boolean }),
	model: AppModel,
	message: AppMessage,
})

export type H = Component.Helper<typeof AppDef>

/** The downloads' bucket at the sidebar's foot, where the downloads peek out from. */
export const BucketButton = Html.ref("App.bucket", "button")
