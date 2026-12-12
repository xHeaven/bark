/**
 * The browser's own UI: a Dia-style top bar over an Arc-style sidebar. The top bar runs across the window:
 * the window controls with the sidebar toggle and navigation, the address, and at its right end the pinned
 * extensions and the site controls' button (`SiteControls.ts` draws their popover). The sidebar, from the
 * top: the Favorites grid, the Pinned tabs, a divider that clears Today, a New Tab row, the Today tabs, the
 * media player while a tab off screen plays, and the bottom bar with the profiles. Each profile's tabs are
 * a pane of their own, side by side, and a two-finger swipe slides between them as Arc's spaces do
 * (`SwipeProfiles`). The address and New Tab open the command palette (`Palette.ts`) rather than taking
 * text here. The active tab is not drawn here: the shell lays its view beside the docked sidebar.
 * A split's panes are the shell's too; drawn here are only what shows between them, the dividers that
 * resize them and the ring round the focused one (`PagePanes`), and its one row in the sidebar.
 *
 * This file has the sidebar, `update` and `view`. Their parts are in `app/`: the messages, Model and refs
 * (`def.ts`), the mounts (`mounts.ts`), the tab rows (`TabRows.ts`) and Pinned's folders (`Folders.ts`),
 * the bars and the address (`Bars.ts`), the media players (`Media.ts`) and the page's place (`Page.ts`).
 */
import {
	BrowserState,
	clampSidebarWidth,
	downloadProgress,
	FolderId,
	isActive,
	DEFAULT_PROFILE_ID,
	dragDivider,
	evenSizes,
	MIN_PANE_WIDTH,
	paletteModeOf,
	splitOf,
	clearedToday,
	type Profile,
	Rect,
	SIDEBAR_WIDTH,
	ShellCommand,
	type MediaAction,
	type PinnedFolder,
	type Tab,
	TabId,
	TabZone,
	type UpdateState,
	updateShown,
} from "@bark/protocol"
import { Command, Component, Subscription } from "@effect/ui"
import { HtmlCommand } from "@effect/ui/html"
import { Effect, Layer, Match, Option, Stream } from "effect"
import { AgentOrb } from "./AgentOrb.ts"
import { Favicon, type Glyph, Icon, ProfileMark } from "./Icon.ts"
import { CHECK_MS } from "./motion.ts"
import { silent } from "./overlay-exit.ts"
import { Dragged, DropSlot, pinnedIndex, type PinnedRow, pinnedTree, sameSlot } from "./pinned.ts"
import { runAction, send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { SELECTING_MS, selectsAhead, stillSelecting, withActive } from "./selection.ts"
import { activeTab, titleOf } from "./tabs.ts"
import { TAB_DRAG } from "./SplitDrop.ts"
import { shownTheme, shownWindowOpacity, themeStyle, windowVeil } from "./theme.ts"
import {
	AllMenusButton,
	AppDef,
	appMenuButton,
	AppMessage,
	AppModel,
	BucketButton,
	FOLDER_DRAG,
	FolderNameInput,
	type H,
	NewMenuButton,
	SiteControlsButton,
	TabNameInput,
} from "./app/def.ts"
import { SelectAtOnce, SwipeProfiles, TrackOffScreenTabs, TrackSidebarEdge } from "./app/mounts.ts"
import {
	droppedOn,
	DropZone,
	FavoriteTile,
	orbLookOf,
	type Pane,
	TabNameField,
	TodayRows,
} from "./app/TabRows.ts"
import { SidebarMods } from "./app/Mods.ts"
import { LiveFolderView, PinnedRows } from "./app/Folders.ts"
import {
	CaptionButtons,
	NavButtons,
	ReloadButton,
	SidebarAddress,
	TopBar,
	UnifiedBar,
	WindowButtons,
} from "./app/Bars.ts"
import { MediaStack } from "./app/Media.ts"
import { Backdrops, EmptyPage, PagePanes } from "./app/Page.ts"

/** How long the copy button shows its check after copying (`CHECK_MS`). */
class WaitAfterCopy extends Command.Service<WaitAfterCopy>()("address/WaitAfterCopy", {
	args: {},
	success: AppMessage,
	// A second copy restarts the wait, so the check stays for the whole time after the last one.
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(() => Effect.sleep(CHECK_MS).pipe(Effect.as(AppMessage.CompletedWaitAfterCopy()))),
	)
}

/** How long a tab clicked ahead of the shell is drawn selected without the shell saying so. */
class ExpireSelecting extends Command.Service<ExpireSelecting>()("tabs/ExpireSelecting", {
	args: {},
	success: AppMessage,
	// Each click starts the wait again: it is the last one the shell has to answer.
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.sleep(`${SELECTING_MS} millis`).pipe(Effect.as(AppMessage.ExpiredSelecting())),
		),
	)
}

/**
 * How long the pointer rests on the bucket before the downloads peek out, so passing over it on the way to
 * somewhere else shows nothing.
 */
const HOVER_INTENT_MS = 140

/** Waits out the pointer's rest on the bucket (`HOVER_INTENT_MS`). */
class WaitForHoverIntent extends Command.Service<WaitForHoverIntent>()("bucket/WaitForHoverIntent", {
	args: {},
	success: AppMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.sleep(HOVER_INTENT_MS).pipe(Effect.as(AppMessage.CompletedHoverIntent())),
		),
	)
}

/**
 * Which tabs there are, in what order and where: a change to it (pinning, a drop, a close) animates; a new
 * title or a page loading doesn't, so those commit at once.
 */
const arrangementOf = (browser: BrowserState) =>
	[
		...browser.tabs.map((tab) => `${tab.zone}:${tab.folder ?? ""}:${tab.id}`),
		// A folder collapsing or expanding is not a change of arrangement: its rows fold away in place
		// (`.pinned-folder-body`), with the rows below following them down or up, rather than gliding.
		...browser.folders.map((folder) => `${folder.id}:${folder.parent ?? ""}:${folder.at}`),
	].join(" ")

const inZone = (browser: BrowserState | null, zone: TabZone) =>
	browser === null ? [] : browser.tabs.filter((tab) => tab.zone === zone)

/** The Pinned tree of the profile on screen. */
const activePinned = (browser: BrowserState | null): ReadonlyArray<PinnedRow> =>
	browser === null
		? []
		: pinnedTree(
				inZone(browser, "Pinned"),
				browser.folders.filter((folder) => folder.profile === browser.activeProfileId),
			)

/**
 * A dropped tab lands before the tab at `slot.index` in its zone or folder. The shell counts that index
 * among the other children there, so one moved down its own zone or folder lands one earlier. In Pinned
 * a tab dropped on a tab makes a folder of the two, and one dropped on a folder's header goes in first.
 */
const dropped = AppDef.update("Dropped", ($, { item, slot }) => {
	const cleared = $.evolve({ dragging: null, dropSlot: null })
	const moveTo = (folder: FolderId | null, index: number) =>
		item._tag === "Tab"
			? send(ShellCommand.cases.MovePinnedTab.make({ id: item.id, folder, index }))
			: send(ShellCommand.cases.MoveFolder.make({ id: item.id, parent: folder, index }))
	return Match.valueTags(slot, {
		Zone: ({ zone, index }) => {
			if (item._tag === "Folder") return cleared
			const tabs = inZone($.model.browser, zone)
			// A tab in a split takes the split along, except into Favorites, where it goes alone. The shell
			// counts the index among the zone's tabs that are not moving.
			const split = zone === "Favorite" ? undefined : splitOf($.model.browser?.splits ?? [], item.id)
			const moving: ReadonlyArray<TabId> = split?.tabs ?? [item.id]
			const from = tabs.findIndex((tab) => moving.includes(tab.id))
			const at = tabs.slice(0, index).filter((tab) => !moving.includes(tab.id)).length
			if (from === at && from !== -1) return cleared
			return cleared.run(send(ShellCommand.cases.MoveTab.make({ id: item.id, zone, index: at })))
		},
		Pinned: ({ folder, index }) => {
			// A split's tab moves the split, as one.
			const moving =
				item._tag === "Tab"
					? (splitOf($.model.browser?.splits ?? [], item.id)?.tabs ?? [item.id])
					: [item.id]
			const at = pinnedIndex(activePinned($.model.browser), folder, index, moving)
			return at === null ? cleared : cleared.run(moveTo(folder, at))
		},
		Onto: ({ tab }) =>
			item._tag === "Tab" && item.id !== tab
				? cleared.run(send(ShellCommand.cases.CreateFolder.make({ at: tab, add: item.id })))
				: cleared,
		Into: ({ folder }) => (item.id === folder ? cleared : cleared.run(moveTo(folder, 0))),
	})
})

/** Ends the folder's editing, if one is edited, and sends the shell `nameOf` it as its name. */
const endFolderRename = (nameOf: (model: AppModel, folder: PinnedFolder | undefined) => string) =>
	AppDef.update(($) => {
		const id = $.model.renaming
		if (id === null) return $.model
		const folder = $.model.browser?.folders.find((each) => each.id === id)
		return $.evolve({ renaming: null, folderName: null, renamed: id }).run(
			send(ShellCommand.cases.RenameFolder.make({ id, name: nameOf($.model, folder) })),
		)
	})

/** Enter, or the field losing the keyboard, keeps what was typed. */
const keptFolderName = endFolderRename((model, folder) => model.folderName ?? folder?.name ?? "")

/** Escape keeps the name it had. */
const escapedFolderName = endFolderRename((_model, folder) => folder?.name ?? "")

/** Ends the tab's editing, if one is edited, and sends the shell `nameOf` it as its name. */
const endTabRename = (nameOf: (model: AppModel, tab: Tab | undefined) => string) =>
	AppDef.update(($) => {
		const id = $.model.renamingTab
		if (id === null) return $.model
		const tab = $.model.browser?.tabs.find((each) => each.id === id)
		return $.evolve({ renamingTab: null, tabName: null, renamedTab: id }).run(
			send(ShellCommand.cases.RenameTab.make({ id, name: nameOf($.model, tab) })),
		)
	})

/** Enter, or the field losing the keyboard, keeps what was typed, or the name it showed. */
const keptTabName = endTabRename((model, tab) => model.tabName ?? (tab === undefined ? "" : titleOf(tab)))

/** Escape keeps the name it had: the one it was given, or none. */
const escapedTabName = endTabRename((_model, tab) => tab?.name ?? "")

/** The bottom bar's plus, which turns into a cross while its menu (`NewMenu.ts`) is open. */
const NewButton = (h: H, open: boolean) =>
	h.button
		.ref(NewMenuButton)
		.class("icon-button", "new-button", open && "open")
		.attrs({ "aria-label": "New", "aria-haspopup": "menu", "aria-expanded": String(open) })
		.on("click", AppMessage.ClickedNew())
		.children(Icon(h, "plus"))

/**
 * One profile's tabs: Favorites, the profile's name, Pinned, the divider, New Tab and Today. Only the
 * active profile's pane takes the pointer and drops; its neighbours are drawn so a swipe shows them coming in.
 */
const ProfilePane = (h: H, model: AppModel, profile: Profile, active: boolean) => {
	// The active profile's tabs are the state's own.
	const tabs = active && model.browser !== null ? model.browser.tabs : profile.tabs
	const inPane = (zone: TabZone) => tabs.filter((tab) => tab.zone === zone)
	const favorites = inPane("Favorite")
	const pinned = inPane("Pinned")
	const today = inPane("Today")
	const mods = active ? (model.browser?.mods ?? []) : []
	const folders = (model.browser?.liveFolders ?? []).filter((each) => each.profile === profile.id)
	const pinnedRows = pinnedTree(
		pinned,
		(model.browser?.folders ?? []).filter((each) => each.profile === profile.id),
	)
	const activeUrl = tabs.find((tab) => tab.id === profile.activeTabId)?.url ?? null
	const dragging = active && model.dragging !== null
	const offScreen = new Set<string>(model.offScreen)
	const pane: Pane = {
		activeTabId: profile.activeTabId,
		dropSlot: active ? model.dropSlot : null,
		dragging: active ? model.dragging : null,
		renaming: active ? model.renaming : null,
		folderName: model.folderName,
		renamingTab: active ? model.renamingTab : null,
		tabName: model.tabName,
		named: (id) => active && !offScreen.has(id),
		driving: model.browser?.agent.driving ?? [],
		orb: orbLookOf(model.browser),
		splits: model.browser?.splits ?? [],
	}
	const palette = active && model.browser !== null ? paletteModeOf(model.browser) : null
	// The profile's name, just above Pinned, takes a drop as the top of Pinned: a tab carried up past the
	// first row, a folder's header above all, still lands first.
	const topOfPinned = DropSlot.cases.Pinned.make({ folder: null, index: 0 })
	// The line parts Pinned from Today, and carries Clear: with nothing pinned it stays while Clear has work.
	const parted =
		pinnedRows.length > 0 ||
		folders.length > 0 ||
		mods.some(
			(mod) =>
				mod.enabled &&
				!mod.hidden?.includes("sidebar") &&
				(mod.manifest.sidebar || mod.manifest.ui?.sidebar || mod.manifest.provider),
		) ||
		dragging
	const clearable = clearedToday(today, model.browser?.splits ?? [], profile.activeTabId).length > 0
	return h.div
		.class("profile-pane", active && "active", profile.private && "private")
		.attr("aria-label", profile.name)
		.prop("inert", !active)
		.children(
			(favorites.length > 0 || dragging) &&
				DropZone(
					h.div.class("favorites-zone", favorites.length === 0 && "empty"),
					DropSlot.cases.Zone.make({ zone: "Favorite", index: favorites.length }),
				).children(
					favorites.length === 0
						? h.span.class("zone-hint").children("Drop here to add to Favorites")
						: h.ul
								.class("favorites")
								.children(
									favorites.map((each, index) =>
										FavoriteTile(h, each, index, favorites.length, pane),
									),
								),
				),
			// A Favorite is an icon alone, so its name is typed under the grid, beside its icon.
			favorites
				.filter((each) => each.id === pane.renamingTab)
				.map((each) =>
					h.div
						.class("favorite-rename")
						.children(Favicon(h, each), TabNameField(h, each, pane.tabName)),
				),
			profile.private
				? // The Private profile is not renamed: it says what it is, and its menu closes it.
					h.div
						.class("profile-header", "private")
						.dropTarget({ accepts: [TAB_DRAG, FOLDER_DRAG], dropEffect: "move" })
						.on("dragover", () => AppMessage.DraggedOver({ slot: topOfPinned }))
						.on("drop", ({ data }) => droppedOn(data, topOfPinned))
						.attr(
							"title",
							"Private: nothing here is kept, and it all goes when you close it or quit",
						)
						.on(
							"contextmenu",
							({ x, y }) => AppMessage.RightClickedProfile({ id: profile.id, x, y }),
							{ preventDefault: true },
						)
						.children(
							ProfileMark(h, profile),
							h.span.class("profile-header-name").children(profile.name),
							h.span.class("private-note").children("Nothing is kept"),
						)
				: h.button
						.class("profile-header")
						.dropTarget({ accepts: [TAB_DRAG, FOLDER_DRAG], dropEffect: "move" })
						.on("dragover", () => AppMessage.DraggedOver({ slot: topOfPinned }))
						.on("drop", ({ data }) => droppedOn(data, topOfPinned))
						.attrs({
							title: `Rename ${profile.name} or Change Its Icon`,
							"aria-haspopup": "dialog",
						})
						.on("click", ({ x, y }) => AppMessage.ClickedProfileName({ id: profile.id, x, y }))
						.on(
							"contextmenu",
							({ x, y }) => AppMessage.RightClickedProfile({ id: profile.id, x, y }),
							{ preventDefault: true },
						)
						.children(
							ProfileMark(h, profile),
							h.span.class("profile-header-name").children(profile.name),
						),
			h.div
				.class("tab-scroll")
				// The list's rows glide inside its group, which clips them to the list (`styles.css`).
				.style({ viewTransitionName: active ? "tab-list" : "none" })
				.children(
					SidebarMods(h, profile.id, mods, "abovePins"),
					folders.length > 0 &&
						h.div
							.class("live-folders")
							.children(folders.map((folder) => LiveFolderView(h, folder, activeUrl))),
					(pinnedRows.length > 0 || dragging) &&
						DropZone(
							h.div.class("pinned-zone", pinnedRows.length === 0 && "empty"),
							DropSlot.cases.Pinned.make({ folder: null, index: pinnedRows.length }),
						).children(
							pinnedRows.length === 0
								? h.span.class("zone-hint").children("Drop here to pin")
								: h.ul.class("tabs").children(PinnedRows(h, pinnedRows, null, pane)),
						),
					SidebarMods(h, profile.id, mods, "belowPins"),
					(parted || clearable) &&
						h.div
							.class("divider")
							// Named only in the active pane: a view transition needs each name once.
							.style({ viewTransitionName: active ? "divider" : "none" })
							.children(
								h.hr,
								clearable &&
									h.button
										.class("clear")
										.on("click", AppMessage.ClickedClearToday())
										.children(Icon(h, "clear"), "Clear"),
							),
					h.button
						.class("new-tab", palette === "NewTab" && "opening")
						.style({ viewTransitionName: active ? "new-tab" : "none" })
						.on("click", AppMessage.ClickedNewTab())
						.children(Icon(h, "plus"), "New Tab"),
					DropZone(
						h.div.class("today-zone"),
						DropSlot.cases.Zone.make({ zone: "Today", index: today.length }),
					).children(
						h.ul.class("tabs").children(TodayRows(h, today, model.browser?.groups ?? [], pane)),
					),
				),
		)
}

/**
 * A profile's icon in the bottom bar, as Arc's spaces: the active one in its colour, the rest dimmed.
 * Click another profile's icon to go to it, and the active one's to edit its theme; right-click any for
 * its menu (Change Icon, Edit Theme, Delete).
 */
const ProfileButton = (h: H, profile: Profile, active: boolean, editing: boolean) =>
	h.button
		.class("space", active && "active", active && editing && "editing", profile.private && "private")
		.attrs({
			// The Private profile always wears its own theme.
			title: active && !profile.private ? `${profile.name}: Edit Theme` : profile.name,
			"aria-label": profile.name,
			"aria-current": active ? "true" : "false",
		})
		// The active profile's icon opens its theme, as clicking the space does in Arc.
		// Another profile's icon is `SelectAtOnce`'s to send.
		.attr("data-select-profile", active ? undefined : profile.id)
		.on("click", () => (active && !profile.private ? AppMessage.ClickedSpace() : undefined))
		.on("contextmenu", ({ x, y }) => AppMessage.RightClickedProfile({ id: profile.id, x, y }), {
			preventDefault: true,
		})
		.children(ProfileMark(h, profile))

/** How much of the bucket's ring shows while a download's size is not known: it spins rather than fills. */
const UNKNOWN_PROGRESS = 0.25

/** The bucket: an inbox, with a ring round it filling up while something downloads. */
const Bucket = (h: H, browser: BrowserState | null) => {
	const active = browser?.downloads.filter(isActive) ?? []
	const total = active.reduce((sum, each) => sum + each.totalBytes, 0)
	const received = active.reduce((sum, each) => sum + each.receivedBytes, 0)
	const known = total > 0 && active.every((each) => downloadProgress(each) !== null)
	const open = browser?.overlay?._tag === "Downloads"
	return h.button
		.ref(BucketButton)
		.class("bucket", active.length > 0 && "busy", !known && "indeterminate", open && "open")
		.attrs({ "aria-label": "Downloads", title: "Downloads" })
		.style({ "--progress": `${(known ? received / total : UNKNOWN_PROGRESS) * 360}deg` })
		.on("mouseenter", AppMessage.EnteredBucket())
		.on("mouseleave", AppMessage.LeftBucket())
		.on("click", AppMessage.ClickedBucket())
		.children(Icon(h, "downloads"))
}

/** The speech bubble beside the bucket: opens the feedback sheet (`Feedback.ts`), as ⌥⌘F does. */
const FeedbackButton = (h: H, open: boolean) =>
	h.button
		.class("feedback-button", open && "open")
		.attrs({ "aria-label": "Send Feedback", title: "Send Feedback (⌥⌘F)", "aria-haspopup": "dialog" })
		.on("click", AppMessage.ClickedFeedback())
		.children(Icon(h, "chat"))

const Sidebar = (h: H, model: AppModel) => {
	const browser = model.browser
	const profiles = browser?.profiles ?? []
	const activeIndex = Math.max(
		0,
		profiles.findIndex((each) => each.id === browser?.activeProfileId),
	)
	const dragging = model.dragging !== null
	const addressInSidebar = browser?.addressBar === "Sidebar"
	const unified = browser?.addressBar === "Unified"
	return (
		h.aside
			.class("sidebar", dragging && "dragging")
			.onMount(SelectAtOnce({}))
			// Hidden, it slides away but stays in the page, out of reach of the pointer and the keyboard.
			.prop(
				"inert",
				browser?.sidebarVisible === false && !(h.props.floating && browser.sidebarFloating),
			)
			.children(
				// Room for the traffic lights, or the sidebar's own in full screen, where macOS hides them, and
				// off macOS, where the system's would sit over the page's top right; with
				// the address in the sidebar, navigation too, and the address under them. In Unified mode the
				// top bar carries them across the window, so Favorites start at the top. Off macOS with the
				// buttons hidden there is nothing here but navigation, and with the address on top the row is
				// not drawn at all (`.app.no-window-buttons`), so the tabs move up.
				!unified &&
					(!h.props.floating || addressInSidebar) &&
					h.div.class("titlebar").children(
						Match.value(browser?.windowButtons ?? "System").pipe(
							Match.when("System", () =>
								h.props.floating ? WindowButtons(h, false) : h.div.class("traffic-lights"),
							),
							Match.when("FullScreen", () => WindowButtons(h, true)),
							Match.when("Windows", () => CaptionButtons(h)),
							Match.when("Hidden", () => null),
							Match.exhaustive,
						),
						addressInSidebar && [
							h.div.class("spacer"),
							...NavButtons(h, browser),
							ReloadButton(h, model, "icon-button"),
						],
					),
				addressInSidebar && SidebarAddress(h, model),
				h.div
					.class("profile-viewport", dragging && "dragging")
					.onMount(SwipeProfiles({ ids: profiles.map(({ id }) => id), index: activeIndex }))
					.children(
						h.div
							.class("profile-track")
							.onMount(
								TrackOffScreenTabs({
									arrangement: browser === null ? "" : arrangementOf(browser),
									profile: browser?.activeProfileId ?? DEFAULT_PROFILE_ID,
								}),
							)
							.children(
								profiles.map((each, index) =>
									ProfilePane(h, model, each, index === activeIndex),
								),
							),
					),
				AgentBar(h, model),
				browser !== null && UpdateBar(h, browser.update),
				browser !== null && browser.nowPlaying.length > 0 && MediaStack(h, browser.nowPlaying),
				h.footer.class("bottom-bar").children(
					h.div
						.class("bottom-start")
						.children(
							Bucket(h, browser),
							FeedbackButton(h, browser?.overlay?._tag === "Feedback"),
						),
					h.nav
						.class("spaces")
						.attr("aria-label", "Profiles")
						.children(
							profiles.map((each, index) =>
								ProfileButton(
									h,
									each,
									index === activeIndex,
									browser?.overlay?._tag === "ThemeEditor",
								),
							),
						),
					NewButton(h, browser?.overlay?._tag === "NewMenu"),
				),
			)
	)
}

/** A measured element's box, as the shell takes an anchor: `null` when there was none to measure. */
const anchorOf = (rect: Option.Option<Rect>): Rect | null =>
	Option.match(rect, {
		onNone: () => null,
		onSome: ({ x, y, width, height }) => ({ x, y, width, height }),
	})

/** Where the bucket is, for the downloads' card and its stand-in in the overlay's view. */
const measureBucket = (expanded: boolean) =>
	HtmlCommand.measure(BucketButton, (rect) =>
		AppMessage.CompletedMeasureBucket({
			anchor: anchorOf(rect),
			expanded,
		}),
	)

/**
 * Shows while an agent is connected or still has tabs it acts on, with Stop: that disconnects every
 * agent and lets go of their tabs, and agent control stays on for the next one.
 */
const AgentBar = (h: H, model: AppModel) => {
	const agent = model.browser?.agent
	if (agent === undefined || (agent.clients === 0 && agent.driving.length === 0)) return null
	const tabs = agent.driving.length === 1 ? "1 tab" : `${agent.driving.length} tabs`
	return h.div
		.class("agent-bar")
		.attr("role", "status")
		.children(
			AgentOrb(h, orbLookOf(model.browser)),
			h.span
				.class("agent-label")
				.children(agent.clients > 0 ? `Agent connected · ${tabs}` : `Agent used ${tabs}`),
			h.button.class("agent-stop").on("click", AppMessage.ClickedStopAgents()).children("Stop"),
		)
}

/**
 * Bark's update, as Arc shows it at the sidebar's foot: Restart to Update once one is downloaded, and how
 * a check the user asked for goes. A quiet check shows nothing until its update is ready.
 */
const UpdateBar = (h: H, update: UpdateState) => {
	const shown = updateShown(update)
	if (shown === null) return null
	const line = (glyph: Glyph | null, text: string, look: "busy" | "done" | "failed") =>
		h.div
			.class("update-bar", look)
			.attrs({ role: "status", title: text })
			.children(glyph !== null && Icon(h, glyph), h.span.class("update-label").children(text))
	return Match.value(shown).pipe(
		Match.tagsExhaustive({
			Idle: () => null,
			Checking: () => line("reload", "Checking for updates…", "busy"),
			Downloading: () => line("downloads", "Downloading the update…", "busy"),
			UpToDate: () => line("check", `Bark ${update.version} is up to date`, "done"),
			Failed: ({ message }) => line(null, message, "failed"),
			Ready: ({ version }) =>
				h.button
					.class("update-bar", "ready")
					.attr("title", `Restart Bark to update to ${version}`)
					.on("click", AppMessage.ClickedRestartToUpdate())
					.children(
						Icon(h, "sparkle"),
						h.span.class("update-label").children("Restart to Update"),
						h.span.class("update-version").children(version),
					),
		}),
	)
}

const controlMedia = (id: TabId, action: MediaAction) =>
	send(ShellCommand.cases.ControlMedia.make({ id, action }))

const AppNoDeps = AppDef.make({
	init: () => ({
		browser: null,
		dragging: null,
		dropSlot: null,
		resizeFrom: null,
		splitResize: null,
		copiedLink: false,
		reloads: 0,
		hoveringBucket: false,
		offScreen: [],
		selecting: null,
		renaming: null,
		folderName: null,
		renamed: null,
		renamingTab: null,
		tabName: null,
		renamedTab: null,
	}),
	update: {
		// A new profile on screen slides in with its pane instead.
		ChangedBrowserState: ($, { state: sent }) => {
			// A tab clicked a moment ago stays drawn selected while the states sent before the click arrive.
			const selecting = stillSelecting($.model.selecting, sent)
			const state = selecting === null ? sent : withActive(sent, selecting.id)
			// A drop on the page's edge can take the dragged row away before its `dragend` comes, which then
			// never does: the drag is over once the edges stop taking it.
			const dropped =
				$.model.browser?.overlay?._tag === "SplitDrop" && state.overlay?._tag !== "SplitDrop"
			const evolved = dropped
				? $.evolve({ browser: state, selecting, dragging: null, dropSlot: null })
				: $.evolve({ browser: state, selecting })
			const arranged =
				$.model.browser !== null &&
				$.model.browser.activeProfileId === state.activeProfileId &&
				arrangementOf($.model.browser) !== arrangementOf(state)
					? evolved.viewTransition(["tabs"])
					: evolved
			// A tab chosen to rename (Rename Tab…, or a double-click): its name is selected, to type over.
			const ownsSidebar = $.props.floating === (state.sidebarAutoHide && !state.sidebarVisible)
			const nextTab = ownsSidebar ? state.renamingTab : null
			const changed =
				nextTab === null
					? $.model.renamingTab === null && $.model.renamedTab === null
						? arranged
						: arranged.evolve({ renamingTab: null, tabName: null, renamedTab: null })
					: nextTab === $.model.renamingTab || nextTab === $.model.renamedTab
						? arranged
						: arranged
								.evolve({ renamingTab: nextTab, tabName: null, renamedTab: null })
								.run(HtmlCommand.focus(TabNameInput, silent))
								.run(HtmlCommand.select(TabNameInput, silent))
			const next = ownsSidebar ? state.renamingFolder : null
			if (next === null)
				return $.model.renaming === null && $.model.renamed === null
					? changed
					: changed.evolve({ renaming: null, folderName: null, renamed: null })
			if (next === $.model.renaming || next === $.model.renamed) return changed
			// A new folder, or one chosen to rename: its name is selected, to type over.
			return changed
				.evolve({ renaming: next, folderName: null, renamed: null })
				.run(HtmlCommand.focus(FolderNameInput, silent))
				.run(HtmlCommand.select(FolderNameInput, silent))
		},
		ClickedCopyLink: ($) =>
			$.evolve({ copiedLink: true }).run(runAction("CopyUrl")).run(WaitAfterCopy.make({})),
		CompletedWaitAfterCopy: ($) => $.evolve({ copiedLink: false }),
		// The popover's arrow points at the button, so the shell is told where the button is.
		ClickedSiteControls: ($) =>
			$.run(
				HtmlCommand.measure(SiteControlsButton, (rect) =>
					AppMessage.CompletedMeasureSiteControls({
						anchor: anchorOf(rect),
					}),
				),
			),
		CompletedMeasureSiteControls: ($, { anchor }) =>
			anchor === null ? $.model : $.run(send(ShellCommand.cases.OpenSiteControls.make({ anchor }))),
		// With no tab on screen there is no address to edit: the palette opens a new one.
		ClickedAddress: ($) =>
			$.run(
				send(
					ShellCommand.cases.OpenPalette.make({
						mode: activeTab($.model.browser) === undefined ? "NewTab" : "CurrentTab",
					}),
				),
			),
		// `SelectAtOnce` has sent the shell `SelectTab` already, from the click's own task.
		ClickedTab: ($, { id }) => {
			const browser = $.model.browser
			if (browser === null || !selectsAhead(browser, id)) return $.model
			// A click before the shell got to the last one is still ahead of the tab the shell has selected.
			const from = $.model.selecting?.from ?? browser.activeTabId
			return $.evolve({ browser: withActive(browser, id), selecting: { id, from } }).run(
				ExpireSelecting.make({}),
			)
		},
		// The shell never said: what it last said stands (it went A and back before sending anything).
		ExpiredSelecting: ($) => {
			const { browser, selecting } = $.model
			if (browser === null || selecting === null) return $.model
			return $.evolve({ browser: withActive(browser, selecting.from), selecting: null })
		},
		ClickedCloseTab: ($, { id }) => $.run(send(ShellCommand.cases.CloseTab.make({ id }))),
		ClickedRemoveTab: ($, { id }) => $.run(send(ShellCommand.cases.RemoveTab.make({ id }))),
		ClickedTabSound: ($, { id }) => $.run(send(ShellCommand.cases.ToggleTabMuted.make({ id }))),
		ClickedMediaPlayer: ($, { id }) => $.run(send(ShellCommand.cases.SelectTab.make({ id }))),
		ClickedMediaPlay: ($, { id }) => $.run(controlMedia(id, "Play")),
		ClickedMediaPause: ($, { id }) => $.run(controlMedia(id, "Pause")),
		ClickedMediaPrevious: ($, { id }) => $.run(controlMedia(id, "PreviousTrack")),
		ClickedMediaNext: ($, { id }) => $.run(controlMedia(id, "NextTrack")),
		ClickedMediaSound: ($, { id }) => $.run(send(ShellCommand.cases.ToggleTabMuted.make({ id }))),
		ClickedMediaClose: ($, { id }) => $.run(send(ShellCommand.cases.DismissMedia.make({ id }))),
		MiddleClickedTab: ($, { id }) => $.run(send(ShellCommand.cases.CloseTab.make({ id }))),
		RightClickedTab: ($, { id, x, y }) =>
			$.run(send(ShellCommand.cases.ShowTabMenu.make({ id, x: Math.round(x), y: Math.round(y) }))),
		ClickedNewTab: ($) => $.run(send(ShellCommand.cases.OpenPalette.make({ mode: "NewTab" }))),
		ClickedReopenClosedTab: ($) => $.run(runAction("ReopenClosedTab")),
		// The menu stands over the plus, so the shell is told where the plus is.
		ClickedNew: ($) =>
			$.run(
				HtmlCommand.measure(NewMenuButton, (rect) =>
					AppMessage.CompletedMeasureNew({
						anchor: anchorOf(rect),
					}),
				),
			),
		CompletedMeasureNew: ($, { anchor }) =>
			anchor === null ? $.model : $.run(send(ShellCommand.cases.ShowNewMenu.make({ anchor }))),
		ClickedProfileName: ($, { id, x, y }) =>
			$.run(send(ShellCommand.cases.EditProfile.make({ id, x: Math.round(x), y: Math.round(y) }))),
		RightClickedProfile: ($, { id, x, y }) =>
			$.run(send(ShellCommand.cases.ShowProfileMenu.make({ id, x: Math.round(x), y: Math.round(y) }))),
		SwipedToProfile: ($, { id }) => $.run(send(ShellCommand.cases.SelectProfile.make({ id }))),
		ClickedClearToday: ($) => $.run(runAction("ClearToday")),
		HoveredSidebar: ($, { inside }) => $.run(send(ShellCommand.cases.HoverSidebar.make({ inside }))),
		ClickedToggleSidebar: ($) => $.run(runAction("ToggleSidebar")),
		PressedSidebarEdge: ($) =>
			$.model.browser === null
				? $.model
				: $.evolve({ resizeFrom: $.model.browser.sidebarWidth }).run(
						send(ShellCommand.cases.BeginSidebarResize.make({})),
					),
		DraggedSidebarEdge: ($, { dx }) => {
			const from = $.model.resizeFrom
			if (from === null) return $.model
			const width = clampSidebarWidth(from + ($.model.browser?.sidebarSide === "Right" ? -dx : dx))
			return width === $.model.browser?.sidebarWidth
				? $.model
				: $.run(send(ShellCommand.cases.ResizeSidebar.make({ width })))
		},
		ReleasedSidebarEdge: ($) =>
			$.evolve({ resizeFrom: null }).run(send(ShellCommand.cases.EndSidebarResize.make({}))),
		DoubleClickedSidebarEdge: ($) => $.run(runAction("ResetSidebarWidth")),
		ClickedBack: ($) => $.run(runAction("GoBack")),
		ClickedForward: ($) => $.run(runAction("GoForward")),
		ClickedReload: ($) => $.evolve({ reloads: $.model.reloads + 1 }).run(runAction("Reload")),
		ClickedWindowButton: ($, { button }) =>
			$.run(send(ShellCommand.cases.PressWindowButton.make({ button }))),
		// The menu drops from under its button, so the shell is told where the button is.
		ClickedAppMenu: ($, { menu }) =>
			$.run(
				HtmlCommand.measure(menu === null ? AllMenusButton : appMenuButton(menu), (rect) =>
					AppMessage.CompletedMeasureAppMenu({
						menu,
						anchor: anchorOf(rect),
					}),
				),
			),
		CompletedMeasureAppMenu: ($, { menu, anchor }) =>
			anchor === null
				? $.model
				: $.run(
						send(
							ShellCommand.cases.ShowAppMenu.make({
								menu,
								x: Math.round(anchor.x),
								y: Math.round(anchor.y + anchor.height),
							}),
						),
					),
		ClickedStopAgents: ($) => $.run(send(ShellCommand.cases.StopAgents.make({}))),
		ClickedRestartToUpdate: ($) => $.run(runAction("RestartToUpdate")),
		ClickedModCommand: ($, { profile, id, command }) =>
			$.run(send(ShellCommand.cases.OpenModCommand.make({ profile, id, command, detach: false }))),
		ClickedModProvider: ($, { profile, id, action }) =>
			$.run(send(ShellCommand.cases.UseModProvider.make({ profile, id, action }))),
		ClickedModRefresh: ($, { profile, id }) =>
			$.run(send(ShellCommand.cases.RefreshMod.make({ profile, id }))),
		ClickedModLink: ($, { profile, id, url }) =>
			$.run(send(ShellCommand.cases.OpenModLink.make({ profile, id, url }))),
		ClickedLiveFolderHeader: ($, { id }) =>
			$.run(send(ShellCommand.cases.ToggleLiveFolderCollapsed.make({ id }))),
		ClickedLiveFolderItem: ($, { id, url }) =>
			$.run(send(ShellCommand.cases.OpenLiveFolderItem.make({ id, url }))),
		ClickedLiveFolderKey: ($, { id }) => $.run(send(ShellCommand.cases.ConnectLiveFolder.make({ id }))),
		RightClickedLiveFolder: ($, { id, x, y }) =>
			$.run(
				send(ShellCommand.cases.ShowLiveFolderMenu.make({ id, x: Math.round(x), y: Math.round(y) })),
			),
		ClickedGroupHeader: ($, { id }) => $.run(send(ShellCommand.cases.ToggleGroupCollapsed.make({ id }))),
		ClickedCloseGroup: ($, { id }) => $.run(send(ShellCommand.cases.CloseGroup.make({ id }))),
		// While a tab is dragged, the page's edges take it too, into Split View (`SplitDrop.ts`).
		StartedDraggingTab: ($, { id }) =>
			$.evolve({ dragging: Dragged.cases.Tab.make({ id }) }).run(
				send(ShellCommand.cases.BeganTabDrag.make({ id })),
			),
		StartedDraggingFolder: ($, { id }) => $.evolve({ dragging: Dragged.cases.Folder.make({ id }) }),
		EndedDragging: ($) =>
			$.evolve({ dragging: null, dropSlot: null }).run(send(ShellCommand.cases.EndedTabDrag.make({}))),
		PressedSplitDivider: ($, { id, index }) => {
			const split = $.model.browser?.splits.find((each) => each.id === id)
			return split === undefined ? $.model : $.evolve({ splitResize: { id, index, from: split.sizes } })
		},
		DraggedSplitDivider: ($, { dx, room }) => {
			const resizing = $.model.splitResize
			if (resizing === null) return $.model
			const sizes = dragDivider(resizing.from, resizing.index, dx / room, MIN_PANE_WIDTH / room)
			return $.run(send(ShellCommand.cases.ResizeSplit.make({ id: resizing.id, sizes })))
		},
		ReleasedSplitDivider: ($) => $.evolve({ splitResize: null }),
		ClickedReloadTab: ($, { id }) => $.run(send(ShellCommand.cases.ReloadTab.make({ id }))),
		DoubleClickedSplitDivider: ($, { id }) => {
			const split = $.model.browser?.splits.find((each) => each.id === id)
			return split === undefined
				? $.model
				: $.run(
						send(
							ShellCommand.cases.ResizeSplit.make({ id, sizes: evenSizes(split.tabs.length) }),
						),
					)
		},
		DraggedOver: ($, { slot }) =>
			sameSlot($.model.dropSlot, slot) ? $.model : $.evolve({ dropSlot: slot }),
		Dropped: dropped,
		ClickedFolderHeader: ($, { id }) =>
			$.run(send(ShellCommand.cases.ToggleFolderCollapsed.make({ id }))),
		RightClickedFolder: ($, { id, x, y }) =>
			$.run(send(ShellCommand.cases.ShowFolderMenu.make({ id, x: Math.round(x), y: Math.round(y) }))),
		// The shell starts the edit, as it does from the menu, so the next state keeps it going.
		DoubleClickedFolderName: ($, { id }) => $.run(send(ShellCommand.cases.EditFolderName.make({ id }))),
		TypedFolderName: ($, { value }) => $.evolve({ folderName: value }),
		PressedEnterInFolderName: keptFolderName,
		PressedEscapeInFolderName: escapedFolderName,
		BlurredFolderName: keptFolderName,
		// The shell starts the edit, as Rename Tab… in the tab's menu does.
		DoubleClickedTab: ($, { id }) => $.run(send(ShellCommand.cases.EditTabName.make({ id }))),
		TypedTabName: ($, { value }) => $.evolve({ tabName: value }),
		PressedEnterInTabName: keptTabName,
		PressedEscapeInTabName: escapedTabName,
		BlurredTabName: keptTabName,
		ClickedSpace: ($) => $.run(runAction("EditTheme")),
		EnteredBucket: ($) => $.evolve({ hoveringBucket: true }).run(WaitForHoverIntent.make({})),
		LeftBucket: ($) => $.evolve({ hoveringBucket: false }),
		CompletedHoverIntent: ($) =>
			$.model.hoveringBucket && $.model.browser?.overlay === null
				? $.run(measureBucket(false))
				: $.model,
		ClickedBucket: ($) => $.evolve({ hoveringBucket: false }).run(measureBucket(true)),
		ClickedFeedback: ($) => $.run(runAction("SendFeedback")),
		CompletedMeasureBucket: ($, { anchor, expanded }) =>
			$.run(send(ShellCommand.cases.OpenDownloads.make({ anchor, expanded }))),
		ScrolledTabs: ($, { offScreen }) => $.evolve({ offScreen }),
	},
	subscriptions: () => [
		Subscription.make(
			"browserState",
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.states)).pipe(
				Stream.map((state) => AppMessage.ChangedBrowserState({ state })),
			),
		),
	],
	view: (h, model) => {
		const { backdrop } = shownTheme(model.browser)
		const { floating } = h.props
		const armed = model.browser?.sidebarAutoHide && !model.browser.sidebarVisible
		const right = model.browser?.sidebarSide === "Right"
		const root = h.div
			.class(
				"app",
				backdrop.scheme === "Dark" ? "theme-dark" : "theme-light",
				!floating && model.browser?.sidebarVisible === false && "sidebar-hidden",
				right && "sidebar-right",
				floating && "sidebar-panel",
				floating && model.browser?.sidebarFloating && "revealed",
				model.browser !== null && model.browser.windowButtons !== "System" && "own-buttons",
				model.browser?.windowButtons === "Hidden" && "no-window-buttons",
				model.browser?.addressBar === "Sidebar" && "address-in-sidebar",
				model.browser?.addressBar === "Unified" && "address-unified",
				model.resizeFrom !== null && "resizing",
				model.splitResize !== null && "resizing-split",
			)
			.style({
				...themeStyle(backdrop),
				"--veil": String(windowVeil(backdrop.scheme, shownWindowOpacity(model.browser))),
				"--sidebar-width": `${model.browser?.sidebarWidth ?? SIDEBAR_WIDTH}px`,
			})
		if (floating)
			return root
				.on("mouseenter", AppMessage.HoveredSidebar({ inside: true }))
				.on("mouseleave", AppMessage.HoveredSidebar({ inside: false }))
				.children(armed && [Backdrops(h, model.browser), Sidebar(h, model)])
		return root.children(
			Backdrops(h, model.browser, armed),
			model.browser?.addressBar === "TopBar" && TopBar(h, model),
			model.browser?.addressBar === "Unified" && UnifiedBar(h, model),
			!armed && Sidebar(h, model),
			h.div
				.class("sidebar-edge")
				.attr("aria-hidden", "true")
				.on("dblclick", AppMessage.DoubleClickedSidebarEdge())
				.onMount(TrackSidebarEdge()),
			h.main
				.class("content")
				.children(
					model.browser !== null && PagePanes(h, model.browser),
					model.browser !== null &&
						activeTab(model.browser) === undefined &&
						EmptyPage(h, model.browser),
				),
		)
	},
})

export const App = AppNoDeps.pipe(
	Component.provide(
		Layer.mergeAll(
			WaitAfterCopy.layer,
			WaitForHoverIntent.layer,
			ExpireSelecting.layer,
			SendShellCommand.layer,
		).pipe(Layer.provideMerge(ShellBridge.layer)),
	),
)
