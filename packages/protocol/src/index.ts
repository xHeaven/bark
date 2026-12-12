/**
 * What the shell (Electron's main process) and the browser UI (an Effect UI page in its own view) say to
 * each other. The shell owns the tabs and sends the whole `BrowserState` on every change, to the sidebar's
 * view and the command palette's; they send `ShellCommand`s back. Both sides decode what they receive with these Schemas.
 */

export { TabId } from "./tab-id.ts"
export * from "./tab.ts"
export * from "./state.ts"
export * from "./commands.ts"

export {
	DEFAULT_SEARCH_ENGINE,
	isSearchTemplate,
	resolveInput,
	SEARCH_ENGINES,
	SearchEngine,
	type SearchEngineName,
	searchEngineLabel,
	searchUrl,
} from "./address.ts"
export {
	BrowsingData,
	CLEAR_RANGES,
	ClearRange,
	clearRangeLabel,
	clearedSince,
	DEFAULT_BROWSING_DATA,
	forgetHistorySince,
} from "./browsing-data.ts"
export {
	ACTIONS,
	type Action,
	actionAvailable,
	ActionId,
	actionOf,
	actionTitle,
	privateOnScreen,
} from "./actions.ts"
export {
	Archive,
	ARCHIVE_AFTER,
	ArchiveAfter,
	archiveAfterLabel,
	archiveAfterMs,
	ArchivedTab,
	ArchivedTabId,
	ArchiveReason,
	DEFAULT_ARCHIVE_AFTER,
} from "./archive.ts"
export {
	ArcCookies,
	ArcExtension,
	ArcFolder,
	ArcImport,
	ArcImportStep,
	ArcItem,
	ArcLibrary,
	ArcSelection,
	ArcSpace,
} from "./arc.ts"
export {
	BOOST_COLORS,
	BOOST_FONTS,
	BOOST_TINTS,
	Boost,
	BoostChange,
	changedBoost,
	BoostColors,
	boostFor,
	BoostFont,
	boostHostOf,
	BoostId,
	BoostTint,
	emptyBoost,
	isBoostableHost,
} from "./boost.ts"
export {
	ChromiumBrowser,
	ChromiumImport,
	ChromiumImportStep,
	ChromiumProfile,
	ChromiumSelection,
	importFolderName,
} from "./chromium.ts"
export { Channel } from "./channels.ts"
export { MenuEntry, MenuId, OpenMenu } from "./menu.ts"
export { Toast, ToastKind } from "./toast.ts"
export {
	FeedbackDiagnostics,
	FeedbackFiled,
	FeedbackKind,
	FeedbackReport,
	MAX_FEEDBACK_DETAILS,
	MAX_FEEDBACK_SCREENSHOT,
	MAX_FEEDBACK_TITLE,
} from "./feedback.ts"
export { UpdateState, UpdateStatus, updateShown } from "./updates.ts"
export { MediaAction, MediaReport } from "./media.ts"
export {
	LITTLE_ARC_TOOLBAR_HEIGHT,
	LittleArc,
	LittleArcId,
	LittleArcNavigation,
	Peek,
	PEEK_HEADER_HEIGHT,
} from "./links.ts"
export {
	describeVisit,
	History,
	HistoryEntry,
	isRemembered,
	MAX_HISTORY,
	mergeHistory,
	recordVisit,
} from "./history.ts"
export { FOLDER_NAME_MAX, FolderId, NEW_FOLDER_NAME, PinnedFolder } from "./folders.ts"
export {
	clearedToday,
	dragDivider,
	evenSizes,
	MAX_SPLIT_TABS,
	MIN_PANE_WIDTH,
	normalSizes,
	paneSpans,
	type Span,
	SPLIT_GAP,
	SplitId,
	SplitSide,
	withoutPane,
} from "./split.ts"
export {
	isItemTab,
	LiveFolder,
	LiveFolderId,
	LiveFolderItem,
	liveFolderName,
	LiveFolderSource,
	LiveFolderStatus,
	PullRequestRole,
} from "./live-folders.ts"
export {
	canRetry,
	Download,
	DownloadId,
	downloadProgress,
	DownloadState,
	isActive,
	THUMBNAIL_SCHEME,
	thumbnailUrl,
} from "./downloads.ts"
export {
	backdropFor,
	type Hsl,
	lightnessFor,
	SCHEME_LIGHTNESS,
	hexOf,
	hexOfHsl,
	hslOfHex,
	modeOf,
	rgbOf,
	ThemeMode,
	withEditedBackdrop,
	withMode,
} from "./color.ts"
export {
	Backdrop,
	backdropOf,
	clampWindowOpacity,
	DEFAULT_THEME,
	DEFAULT_THEME_ID,
	MAX_THEME_COLORS,
	MIN_WINDOW_OPACITY,
	pickableThemes,
	PRESET_THEMES,
	PRIVATE_THEME,
	PRIVATE_THEME_ID,
	Scheme,
	Theme,
	ThemeColor,
	ThemeId,
	ThemeLook,
	ThemeOrigin,
	WindowTranslucency,
} from "./theme.ts"
export {
	DEFAULT_PROFILE_ID,
	nextProfileIcon,
	nextProfileName,
	nextProfileTheme,
	PROFILE_EMOJI,
	PROFILE_GLYPHS,
	ProfileGlyph,
	ProfileIcon,
	ProfileId,
	profileStep,
} from "./profile.ts"
export {
	AppLink,
	Credentials,
	securityOf,
	SettingsSection,
	settingsPageOf,
	SiteSecurity,
	nextPermissionSetting,
	Overlay,
	PaletteMode,
	PermissionPrompt,
	PermissionSetting,
	PromptAnswer,
	PromptId,
	promptWish,
	Rect,
	SignInId,
	SignInPrompt,
	Site,
	SITE_PERMISSIONS,
	SitePermission,
	SitePermissions,
	ZOOM_MAX,
	ZOOM_MIN,
	ZoomDirection,
	zoomed,
} from "./site.ts"
export {
	clampSidebarWidth,
	SidebarSide,
	SIDEBAR_MAX_DELAY,
	clampSidebarDelay,
	CONTENT_INSET,
	TOP_BAR_HEIGHT,
	UNIFIED_BAR_HEIGHT,
	AddressBarPlace,
	nextAddressBar,
	normalizeAddressBar,
	pageTopOf,
	SIDEBAR_ANIMATION_MS,
	SIDEBAR_MAX_WIDTH,
	SIDEBAR_MIN_WIDTH,
	SIDEBAR_WIDTH,
} from "./sidebar.ts"
export { MOD_STATE_LIMIT } from "./mod-state.ts"
export {
	ONE_PASSWORD_MOD,
	WIDGET_URL,
	ModProvider,
	providerControl,
	InstalledMod,
	ModManifest,
	ModSurface,
	ModView,
	modProblem,
	modCommand,
	hasModSurface,
	modLink,
	MOD_FIELD,
	parseMod,
} from "./mod.ts"
