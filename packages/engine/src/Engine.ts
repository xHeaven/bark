/**
 * Shared contracts for Engine, WindowHost, UiHost and the sessions they create.
 * Views have stable identities. Commands issued before readiness are ordered by the adapter.
 *
 * How it speaks:
 * - What can be read at once (a page's URL, a window's size) is a plain method: a snapshot, never failing.
 * - What the engine does at once and cannot fail (reload, focus, lay out a view) is a plain method too,
 *   so the browser's layout runs in order, within one frame.
 * - What takes time or can fail (capturing a page, running a script, clearing a site's data, installing
 *   an extension) is an `Effect`, failing with the tagged errors below.
 * - What a page, window or download says happened is a `Stream` of tagged events, in order. Each run of
 *   the stream listens afresh, so several can watch the same page; a page's ends once it is destroyed.
 * - What the engine must ask the browser before it goes on (whether a link opens a window, whether a page
 *   may leave) is a handler: a plain function where the engine needs the answer at once, an `Effect` for
 *   one the person is asked (a permission, a sign-in, a device).
 */
import type {
	AppLink,
	Credentials,
	ModProvider,
	ProfileId,
	Rect,
	SitePermission,
	WindowTranslucency,
} from "@bark/protocol"
import { Context, Data, Effect, type Option, Schema, type Scope, Stream } from "effect"
import type { MenuItem } from "./Desktop.ts"

/** A page's id, which the engine gives it for as long as it lives (also once destroyed). */
export const PageId = Schema.Int.pipe(Schema.brand("PageId"))
export type PageId = typeof PageId.Type

export interface CookieDetails {
	readonly url: string
	readonly name: string
	readonly value: string
	readonly domain?: string
	readonly path: string
	readonly secure: boolean
	readonly httpOnly: boolean
	readonly expirationDate?: number
	readonly sameSite: "unspecified" | "no_restriction" | "lax" | "strict"
}

interface Rectangle {
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
}

interface Size {
	readonly width: number
	readonly height: number
}

/** A page's Back and Forward, and where it is among them. */
export interface PageHistory {
	readonly entries: ReadonlyArray<HistoryEntry>
	readonly index: number
}

interface HistoryEntry {
	readonly url: string
	readonly title: string
	/** What the engine keeps of the page there (its scroll, its form), opaque; not saved to disk. */
	readonly state?: string
}

export class ViewFailed extends Data.TaggedError("ViewFailed")<{ readonly cause: unknown }> {}
export class ScriptFailed extends Data.TaggedError("ScriptFailed")<{ readonly cause: unknown }> {}
export class CaptureFailed extends Data.TaggedError("CaptureFailed")<{ readonly cause: unknown }> {}
export class SessionFailed extends Data.TaggedError("SessionFailed")<{ readonly cause: unknown }> {}
export class ExtensionInstallFailed extends Data.TaggedError("ExtensionInstallFailed")<{
	readonly id: string
	readonly cause: unknown
}> {}
export class DevToolsFailed extends Data.TaggedError("DevToolsFailed")<{
	readonly method: string
	readonly message: string
}> {}

/** A frame of a page: the main one, or one in it. */
export interface Frame {
	readonly url: () => string
	readonly isDestroyed: () => boolean
	/**
	 * Runs `code` in the frame's page world and gives what it evaluated to. With `userGesture`, as if the
	 * person had clicked, which Picture in Picture and playing media ask for.
	 */
	// BOUNDARY: what the page's script evaluated to; callers decode it.
	readonly run: (code: string, userGesture?: boolean) => Effect.Effect<unknown, ScriptFailed>
	/** Waits for the frame's document to be ready. */
	readonly domReady: Effect.Effect<void>
}

/** Where a page asked to open a link: Chromium's dispositions, as Electron names them. */
export type OpenDisposition = "NewWindow" | "ForegroundTab" | "BackgroundTab" | "Other"

/** What the page's menu is for: where it was asked for, and what is there. */
export interface ContextMenuRequest {
	readonly x: number
	readonly y: number
	/** The link under the pointer, or "". */
	readonly linkUrl: string
	/** The image's or the media's address, or "". */
	readonly sourceUrl: string
	/** Whether an image with its contents loaded is under the pointer. */
	readonly image: boolean
	readonly editable: boolean
	/** The misspelled word under the pointer, or "". */
	readonly misspelledWord: string
	/** The engine's guesses for the misspelled word. */
	readonly suggestions: ReadonlyArray<string>
	/** The selected text, or "". */
	readonly selection: string
}

export type PageEvent = Data.TaggedEnum<{
	StartedLoading: {}
	StoppedLoading: {}
	/** The page's document finished loading. */
	FinishedLoad: {}
	/** The main frame's document is parsed: the page is about to draw what it has. */
	DomReady: {}
	/** `explicit` is false for a title the engine made up from the address. */
	TitleChanged: { readonly title: string; readonly explicit: boolean }
	/** The main frame went to a new document at `url`. */
	Navigated: { readonly url: string }
	/** A frame moved within its document (a fragment, `pushState`, `replaceState`). */
	NavigatedInPage: { readonly url: string; readonly mainFrame: boolean }
	StartedNavigation: { readonly mainFrame: boolean; readonly sameDocument: boolean }
	/** A frame committed a navigation; `frame` is gone already when it went at once. */
	FrameNavigated: { readonly url: string; readonly mainFrame: boolean; readonly frame: Frame | undefined }
	LoadFailed: {
		readonly code: number
		readonly description: string
		readonly mainFrame: boolean
		/** The load was stopped, or became a download: there is nothing to say. */
		readonly aborted: boolean
	}
	/** The page's renderer went; `crashed` is false for one that ended cleanly. */
	RendererGone: { readonly crashed: boolean }
	/** The page has stopped answering input: its renderer is busy or stuck. */
	Unresponsive: {}
	/** A page that stopped answering answers again. */
	Responsive: {}
	AudioChanged: { readonly audible: boolean }
	FaviconsChanged: { readonly favicons: ReadonlyArray<string> }
	FoundInPage: { readonly requestId: number; readonly matches: number; readonly active: number }
	ContextMenu: { readonly request: ContextMenuRequest }
	/** A link the page opened as a real window (`OpenDisposition` "NewWindow") has its page. */
	OpenedWindow: { readonly popup: Page }
	/** A mouse button went down in the page. */
	MouseDown: {}
	Focused: {}
	EnteredFullScreen: {}
	LeftFullScreen: {}
	/** The page is gone; its stream ends after this. */
	Destroyed: {}
}>
export const PageEvent = Data.taggedEnum<PageEvent>()

/**
 * Whether the page may open the window it asks for. A page whose owner never said opens it, as a window a
 * site opened does for its own sign-in or payment step; the pages that must put no window on screen, an
 * offscreen page and a script's, say so when they are made.
 */
export const openWindowAnswer = (
	handlers: PageHandlers,
	url: string,
	disposition: OpenDisposition,
): "Allow" | "Deny" => handlers.openWindow?.(url, disposition) ?? "Allow"

/**
 * What the engine asks of a page's owner before it goes on, at once. Each one not given keeps the
 * engine's own answer: the page may open windows, keys go to the page, and a page that asks to stay,
 * stays.
 */
export interface PageHandlers {
	/** A link or `window.open` asking for a window or tab; without this a popup may open. */
	readonly openWindow?: (url: string, disposition: OpenDisposition) => "Allow" | "Deny"
	/** A key pressed in the page; `true` takes it from the page. */
	readonly keyDown?: (key: string) => boolean
	/** The page's `beforeunload` asks to stay; `true` leaves anyway. */
	readonly beforeUnload?: () => boolean
}

/** The engine's DevTools protocol for a page, where it has one: Chromium's CDP. */
export interface DevTools {
	readonly isAttached: () => boolean
	readonly attach: Effect.Effect<void, DevToolsFailed>
	readonly detach: () => void
	// BOUNDARY: the protocol's answer, which callers decode.
	readonly send: (
		method: string,
		params: Readonly<Record<string, unknown>>,
		sessionId?: string,
	) => Effect.Effect<unknown, DevToolsFailed>
	/** The protocol's events, across attaches; ends when the page is destroyed. */
	readonly events: Stream.Stream<DevToolsEvent>
}

export type DevToolsEvent = Data.TaggedEnum<{
	Message: {
		readonly method: string
		// BOUNDARY: the event's parameters, which callers decode.
		readonly params: unknown
		/** The session of the target it is from; none for the page's own. */
		readonly sessionId: string | undefined
	}
	Detached: {}
}>
export const DevToolsEvent = Data.taggedEnum<DevToolsEvent>()

/** A page: what a view shows, or a window an extension or a page opened. */
export interface Page {
	readonly id: PageId
	readonly events: Stream.Stream<PageEvent>
	/** Replaces the page's handlers; see `PageHandlers`. */
	readonly handle: (handlers: PageHandlers) => void

	readonly isDestroyed: () => boolean
	/** Its address, or "" before its first navigation commits. */
	readonly url: () => string
	readonly title: () => string
	readonly isLoading: () => boolean
	readonly isAudible: () => boolean
	readonly isMuted: () => boolean
	readonly setMuted: (muted: boolean) => void
	/** Its zoom, 1 at actual size. */
	readonly zoom: () => number
	readonly setZoom: (factor: number) => void

	/** Loads `url`; a load that fails says so as `LoadFailed`. */
	readonly load: (url: string) => void
	/** Loads `url` and waits until it has loaded, or failed to. */
	readonly loadAndWait: (url: string) => Effect.Effect<void>
	/** Loads the history's current entry, with Back and Forward as they were. */
	readonly restore: (history: PageHistory) => void
	readonly history: () => PageHistory
	/** Forgets Back and Forward: the page it shows stays, as the history's only entry. */
	readonly forgetHistory: () => void
	readonly canGoBack: () => boolean
	readonly canGoForward: () => boolean
	readonly goBack: () => void
	readonly goForward: () => void
	readonly reload: () => void
	readonly reloadIgnoringCache: () => void
	/** Ends the page's renderer, stuck or not, and loads the page again in a new one. */
	readonly forceReload: () => void

	readonly focus: () => void
	/** Closes the page; with `askFirst`, its `beforeunload` is asked first (`PageHandlers.beforeUnload`). */
	readonly close: (askFirst?: boolean) => void
	/** Whether the engine slows it while it is out of sight. */
	readonly setBackgroundThrottling: (throttled: boolean) => void
	/** Sends a message to the page's preload: the UI's bridge, or the media preload. */
	readonly send: (channel: string, payload: unknown) => void

	/** Starts a search, or steps to the next or previous match; gives the request's id. */
	readonly find: (text: string, forward: boolean, findNext: boolean) => number
	readonly stopFinding: (selection: "Keep" | "Clear") => void
	readonly print: () => void
	readonly isDevToolsOpen: () => boolean
	readonly openDevTools: (detached?: boolean) => void
	readonly inspectElement: (x: number, y: number) => void
	readonly copyImageAt: (x: number, y: number) => void
	readonly replaceMisspelling: (word: string) => void
	readonly learnSpelling: (word: string) => void
	/** Drags the file out of the window, from this page, with `icon` (a PNG) under the pointer. */
	readonly startDrag: (file: string, icon: Uint8Array | undefined) => void

	/**
	 * Asks the page to draw its next frame even when nothing in it changed. An offscreen page draws only
	 * when something does, so a picture that waits for a frame could otherwise wait forever.
	 */
	readonly invalidate: () => void
	/** A PNG of the page as it shows now, or none when it shows nothing. */
	readonly capture: Effect.Effect<Option.Option<Uint8Array>, CaptureFailed>
	/**
	 * A JPEG of the page as it shows now, at most `maxWidth` pixels wide, or none when it shows nothing:
	 * what the tab is drawn with while it wakes again (`snapshots.ts`).
	 */
	readonly snapshot: (maxWidth: number) => Effect.Effect<Option.Option<Uint8Array>, CaptureFailed>
	/** The page's frames, the main one first. */
	readonly frames: () => ReadonlyArray<Frame>
	/** Runs `code` in the main frame's page world; with `userGesture`, as if the person had clicked. */
	// BOUNDARY: what the script evaluated to; callers decode it.
	readonly run: (code: string, userGesture?: boolean) => Effect.Effect<unknown, ScriptFailed>
	/** Runs `code` in an isolated world of the page's main frame, apart from the page's own scripts. */
	// BOUNDARY: what the script evaluated to; callers decode it.
	readonly runIsolated: (world: number, code: string) => Effect.Effect<unknown, ScriptFailed>
	/** The engine's DevTools protocol for the page, where it has one. */
	readonly devTools: Option.Option<DevTools>
}

/** A view in a window, showing its page. */
export interface View {
	readonly page: Page
	/** Pending hosts buffer commands until the native view exists. Closing cancels pending work. */
	readonly ready: Effect.Effect<void, ViewFailed>
	readonly setBounds: (bounds: Rectangle) => void
	readonly setVisible: (visible: boolean) => void
	readonly setBorderRadius: (radius: number) => void
	readonly setBackgroundColor: (color: string) => void
	/**
	 * The page's top `height` points as it shows now, across its width, as BGRA pixels at the screen's
	 * scale, or none when it shows nothing: what the top bar takes its colour from (`page-color.ts`).
	 */
	readonly captureTop: (height: number) => Effect.Effect<Option.Option<Uint8Array>, CaptureFailed>
}

export type WindowEvent = Data.TaggedEnum<{
	Maximized: {}
	Focused: {}
	Blurred: {}
	Minimized: {}
	Hidden: {}
	EnteredFullScreen: {}
	LeftFullScreen: {}
	/** The window is gone; its stream ends after this. */
	Closed: {}
}>
export const WindowEvent = Data.taggedEnum<WindowEvent>()

export interface WindowOptions {
	readonly size: Size
	readonly minimumSize: Size
	readonly center?: boolean
	/** False for one whose green button zooms rather than going full screen. */
	readonly fullScreenable?: boolean
	/** Where the window's buttons sit over its translucent sidebar. */
	readonly buttons: { readonly x: number; readonly y: number }
	/**
	 * Whether the window opens able to show the desktop through its views' clear parts. Linux can only make
	 * a window see-through as it opens; macOS always can, and Windows 11 turns it on and off (`setTranslucent`).
	 */
	readonly translucent?: boolean
	/**
	 * Off macOS, whether the window's UI draws its own minimize, maximize and close (`windowButtons` in
	 * `BrowserState`) rather than the system's over its top right. On macOS the traffic lights stay.
	 */
	readonly drawsButtons?: boolean
}

/** A window of the browser's: a translucent frame the browser lays its views in. It starts hidden. */
export interface HostWindow {
	readonly events: Stream.Stream<WindowEvent>
	/**
	 * Asked as the window is closed by itself, not by the app quitting: `false` keeps it open, and the
	 * `beforeClose` listeners are not called.
	 */
	readonly guardClose: (guard: () => boolean) => void
	/** Called as the window starts to close, while its pages still answer. */
	readonly beforeClose: (listener: () => void) => void
	/** Called as the window's size changes, at once, so its views keep up with a live resize. */
	readonly onResize: (listener: () => void) => void
	/** Puts the view at `index` among the window's views, or on top of them. */
	readonly addView: (view: View, index?: number) => void
	readonly removeView: (view: View) => void
	/** The window's views, the bottom one first. */
	readonly views: () => ReadonlyArray<View>
	readonly contentSize: () => Size
	/** Where the window's content is on screen, in points. */
	readonly contentBounds: () => Rectangle
	/** Moves and sizes the window so its content is at `bounds` on screen. */
	readonly setContentBounds: (bounds: Rectangle) => void
	readonly isMinimized: () => boolean
	readonly isFullScreen: () => boolean
	readonly setFullScreen: (fullScreen: boolean) => void
	/** Places the system controls above the sidebar or the top bar. */
	readonly setWindowButtons: (visible: boolean, offsetX: number) => void
	/** Lets the desktop show through the window's clear parts, or not, where that can change while it is open. */
	readonly setTranslucent: (translucent: boolean) => void
	/** Whether the window shows the desktop through its clear parts now, after a restart, or never. */
	readonly translucency: () => WindowTranslucency
	readonly minimize: () => void
	/** Maximizes the window, or restores it when it is maximized. */
	readonly toggleMaximized: () => void
	/** The progress under the app's icon, from 0 to 1; `"Indeterminate"`, or `null` for none. */
	readonly setProgress: (progress: number | "Indeterminate" | null) => void
	readonly show: () => void
	readonly showInactive: () => void
	/**
	 * Restores, shows and focuses the window, bringing Bark in front of the app that was, as a click on its
	 * Dock icon does: for a request from outside the window, like the Picture in Picture player's.
	 */
	readonly activate: () => void
	readonly focus: () => void
	readonly close: () => void
	readonly isDestroyed: () => boolean
	readonly isVisible: () => boolean
}

/** A message a page's preload sent the browser: the UI's commands, a page's media report. */
export interface PageMessage {
	readonly page: Page
	readonly fromMainFrame: boolean
	/**
	 * Whether it came from the UI's own document in a UI view's top frame (`createUiView`): only that may
	 * speak for the UI, not a frame in it or a page it was somehow sent to.
	 */
	readonly fromUiDocument: boolean
	// BOUNDARY: what the page sent, decoded by whoever listens on the channel.
	readonly payload: unknown
}

/** A page asking for permissions, as the site controls name them. */
export interface PermissionRequest {
	readonly page: Page
	readonly requestingUrl: string
	readonly mainFrame: boolean
	readonly permissions: ReadonlyArray<SitePermission>
	/** The link to open, when the page asks to open one in another app (`Apps`). */
	readonly link: AppLink | null
}

interface PermissionCheck {
	readonly page: Page | undefined
	readonly requestingOrigin: string
	readonly permissions: ReadonlyArray<SitePermission>
}

interface DeviceChoice {
	readonly id: string
	readonly label: string
}

/**
 * A page asking which device to connect to, or which passkey to sign in with; `asker` is who asks, as a
 * chooser names them.
 */
export interface DeviceRequest {
	readonly kind: "Bluetooth" | "Hid" | "Usb" | "Serial" | "Passkey"
	readonly asker: string
	readonly devices: ReadonlyArray<DeviceChoice>
}

/** A page asking to share the screen, with what there is to share. */
export interface DisplayRequest {
	readonly screens: ReadonlyArray<DeviceChoice>
	readonly windows: ReadonlyArray<DeviceChoice>
}

/** A request to sign in (HTTP authentication) to a site or a proxy. */
export interface SignInRequest {
	readonly page: Page
	readonly host: string
	readonly realm: string
	readonly proxy: boolean
}

type DownloadState = "Progressing" | "Paused" | "Interrupted" | "Completed" | "Cancelled"

export type DownloadEvent = Data.TaggedEnum<{
	Updated: {}
	/** It ended; its stream ends after this. */
	Done: { readonly state: "Completed" | "Cancelled" | "Interrupted" }
}>
export const DownloadEvent = Data.taggedEnum<DownloadEvent>()

/** A download starting in a session. Its file is where `saveTo` put it, which must be said at once. */
export interface Download {
	/** The page it came from; none for one the session started. */
	readonly page: Page | undefined
	readonly url: string
	readonly suggestedName: string
	readonly events: Stream.Stream<DownloadEvent>
	readonly saveTo: (path: string) => void
	readonly state: () => DownloadState
	readonly receivedBytes: () => number
	readonly totalBytes: () => number
	readonly pause: () => void
	readonly resume: () => void
	readonly cancel: () => void
}

/** What the engine asks of a session's owner. */
export interface SessionHandlers {
	/** Answers a page's request; the person may be asked first. */
	readonly requestPermission: (request: PermissionRequest) => Effect.Effect<boolean>
	/** Answers at once whether a permission is granted, without asking. */
	readonly checkPermission: (check: PermissionCheck) => boolean
	/** The source to share, or none. */
	readonly chooseDisplay: (request: DisplayRequest) => Effect.Effect<Option.Option<string>>
	/** The device to connect, or none. */
	readonly chooseDevice: (request: DeviceRequest) => Effect.Effect<Option.Option<string>>
	/** Whether to pair with a Bluetooth device that shows `pin`, if it shows one. */
	readonly confirmPairing: (pin: string | undefined) => Effect.Effect<boolean>
	/** Signs in with what the person typed, or cancels with none. */
	readonly signIn: (request: SignInRequest) => Effect.Effect<Option.Option<Credentials>>
	/** A download started; its `saveTo` must be called before this returns. */
	readonly download: (download: Download) => void
	/** What the session's extensions ask of the browser. */
	readonly extensions: ExtensionHandlers
}

/** What extensions ask the browser for (`chrome.tabs`, `chrome.windows`). */
interface ExtensionHandlers {
	/** Opens a tab and gives its page, woken. */
	readonly createTab: (url: string, active: boolean) => Page
	readonly selectTab: (page: Page) => void
	readonly removeTab: (page: Page) => void
	/** Opens the URLs; the browser has one window, so as tabs in it. */
	readonly createWindow: (urls: ReadonlyArray<string>) => void
	/** Whether to install an extension, asked before the Web Store's button or Settings installs one. */
	readonly approveInstall: (request: ExtensionInstallRequest) => Effect.Effect<boolean>
}

/** An extension about to be installed, which the person is shown first. */
export interface ExtensionInstallRequest {
	readonly id: string
	/** Its name, localized. */
	readonly name: string
	/** BOUNDARY: its `manifest.json` as the store or its file gave it, for `installWarnings` to decode. */
	readonly manifest: unknown
}

interface ExtensionInfo {
	readonly id: string
	readonly name: string
	readonly version: string
}

/** A session's extensions, and how its tabs are told to them. */
export interface ExtensionAction {
	readonly id: string
	readonly anchor: Rect
	readonly alignment: "bottom right" | "bottom left"
	readonly menu: boolean
}
export interface Extensions {
	/** The extension implementing a Bark provider on this engine, or none if unsupported. */
	readonly provider: (provider: ModProvider) =>
		| {
				readonly id: string
				readonly setupPage: string
				readonly helpUrl: string
		  }
		| undefined
	readonly activate: (ui: Page, action: ExtensionAction) => Effect.Effect<void, ScriptFailed>

	readonly list: () => ReadonlyArray<ExtensionInfo>
	readonly has: (id: string) => boolean
	/** Its icon as a PNG of at least `size` pixels square, for a menu; none when it has none. */
	readonly icon: (id: string, size: number) => Uint8Array | undefined
	/**
	 * Installs it from the store the engine's extensions come from (the Chrome Web Store). With `ask`, it is
	 * downloaded and the person asked first (`ExtensionHandlers.approveInstall`); `false` when they cancel.
	 */
	readonly install: (
		id: string,
		options?: { readonly ask: boolean },
	) => Effect.Effect<boolean, ExtensionInstallFailed>
	readonly uninstall: (id: string) => void
	/** An extension was loaded or unloaded. */
	readonly changes: Stream.Stream<void>
	readonly tabAdded: (page: Page, window: HostWindow) => void
	readonly tabSelected: (page: Page) => void
	readonly tabRemoved: (page: Page) => void
	/** The extensions' items for the page's menu. */
	readonly menuItems: (page: Page, request: ContextMenuRequest) => ReadonlyArray<MenuItem>
	/** The popups the extensions' toolbar buttons open, the person's and agents' alike. */
	readonly popups: Stream.Stream<ExtensionPopup>
	/** What the extension logged since the session started, the newest kept, after entry `since`. */
	readonly logs: (id: string, since: number) => ReadonlyArray<ExtensionLog>
}

/**
 * A line an extension logged: from its service worker, from one of its own pages (a popup, its options),
 * or from a content script it put in a page.
 */
export interface ExtensionLog {
	/** Counts up across the session's extensions, so a reader can ask for what came after. */
	readonly seq: number
	/** Milliseconds since the epoch. */
	readonly time: number
	readonly level: "debug" | "info" | "warning" | "error"
	readonly context: "worker" | "page" | "content-script"
	/** The script that logged it. */
	readonly source: string
	readonly line: number
	readonly message: string
}

/** An extension's toolbar popup: a small window of its own over the browser's. */
export interface ExtensionPopup {
	readonly extension: string
	readonly page: Page
	/** Keeps it open when it loses the focus, as it otherwise closes. */
	readonly hold: () => void
	readonly close: () => void
	readonly isOpen: () => boolean
}

/** A message a page logged to its console. */
interface ConsoleMessage {
	readonly level: "debug" | "info" | "warning" | "error"
	readonly message: string
}

/**
 * A page apart from every profile for an agent's script: it loads nothing from the network, is granted
 * nothing, and can call back the browser through its preload (`code-preload.ts`).
 */
export interface ScriptHost {
	readonly page: Page
}

export interface SessionOptions {
	readonly profile: ProfileId
	readonly storage: "Persistent" | "Memory"
	/** Where its extensions live; the engine's own place when undefined. */
	readonly extensionsPath: string | undefined
	/** Extensions installed when it starts, from the store, if it has not got them. */
	readonly preinstall: ReadonlyArray<string>
	/**
	 * Another session's extensions folder it loads too, only reading it: its extensions are not updated, as
	 * that rewrites their folder under the session that owns them.
	 */
	readonly borrowedExtensionsPath: string | undefined
}

/** A profile's session: its cookies and storage, its extensions, and the pages loaded in it. */
export interface Session {
	readonly profile: ProfileId
	readonly extensions: Extensions
	/** Gets it ready: its extensions store, the extensions it starts with, and those it has loaded. */
	readonly ready: Effect.Effect<void>
	/** Clears the origin's cookies and storage, or everything without one. */
	readonly clearData: (origin?: string) => Effect.Effect<void, SessionFailed>
	/**
	 * Clears every site's cookies and storage, as Clear Browsing Data does, preserving the extensions', whose settings and sign-ins are not browsing data.
	 */
	readonly clearSiteData: Effect.Effect<void, SessionFailed>
	/** Empties the HTTP cache. */
	readonly clearCache: Effect.Effect<void, SessionFailed>
	readonly setCookie: (cookie: CookieDetails) => Effect.Effect<void, SessionFailed>
	/** Downloads `url` as a link to it would, with the session's cookies; `download` hears of it. */
	readonly download: (url: string) => void
	/** Fetches `url` as the session's pages would, with its cookies. */
	readonly fetch: (url: string) => Effect.Effect<Response, SessionFailed>
}

/** A certificate a page's site sent that the engine does not trust. */
interface UntrustedCertificate {
	readonly url: string
	readonly error: string
	readonly fingerprint: string
	readonly mainFrame: boolean
}

interface ClientCertificate {
	readonly subject: string
	readonly issuer: string
}

/** What the engine asks about certificates, for every session. */
export interface CertificateHandlers {
	/** Whether to go on to the site anyway, or none for the engine's own answer (refusing it). */
	readonly untrusted: (certificate: UntrustedCertificate) => Option.Option<Effect.Effect<boolean>>
	/** Which of the certificates to identify with, by index, or none. */
	readonly chooseClient: (
		url: string,
		certificates: ReadonlyArray<ClientCertificate>,
	) => Effect.Effect<Option.Option<number>>
}

/** One of the engine's processes that went without being asked to: its kind, and why it went. */
export interface ProcessGone {
	/** `Renderer`, `GPU`, `Utility`…, as the engine names them. */
	readonly process: string
	/** `crashed`, `oom`, `killed`, `launch-failed`…, as the engine names them. */
	readonly reason: string
}

export interface EngineDefinition {
	/** The engine's name and version, for the About panel. */
	readonly version: string
	/** Version fields supplied by the host for release diagnostics. */
	readonly runtimeVersions?: Readonly<Record<string, string>>
	/** The engine's processes that crashed or were killed, a page's renderer among them. */
	readonly processesGone: Stream.Stream<ProcessGone>
	readonly capabilities: EngineCapabilities
	readonly automation?: Automation
	/** A view for a web page of the session's. */
	readonly createPageView: (session: Session) => View
	/** Starts a profile's session; `handlers` answer what it asks. */
	readonly createSession: (
		options: SessionOptions,
		handlers: SessionHandlers,
	) => Effect.Effect<Session, never, Scope.Scope>
	/** Answers certificate questions until the scope closes. */
	readonly handleCertificates: (handlers: CertificateHandlers) => Effect.Effect<void, never, Scope.Scope>
}

export interface EngineCapabilities {
	readonly extensions: boolean
	readonly isolatedWorlds: boolean
	readonly pictureInPicture: boolean
	readonly widevine: "Unsupported" | "Pending" | "Ready"
}

export interface Automation {
	/**
	 * A page of the session's, out of sight and drawn off screen at `size`, never slowed down, until the
	 * scope closes.
	 */
	readonly createOffscreenPage: (session: Session, size: Size) => Effect.Effect<Page, never, Scope.Scope>
	/** A page for an agent's script; `call` answers what it asks of the browser. Closed with the scope. */
	readonly createScriptHost: (
		// BOUNDARY: what the script passed, and what goes back to it; the control server decodes and encodes.
		call: (tag: string, payload: unknown) => Promise<unknown>,
		/** Called at once with each message the page logs, so none is lost as the script ends. */
		onConsole: (message: ConsoleMessage) => void,
	) => Effect.Effect<ScriptHost, never, Scope.Scope>
}
export interface WindowHostDefinition {
	readonly createWindow: (options: WindowOptions) => HostWindow
	/** Whether any window of the app has the keyboard: a browser's, a popup's, detached DevTools. */
	readonly hasFocus: () => boolean
	/** The browser's window that has the keyboard, if one does. */
	readonly focusedWindow: () => HostWindow | undefined
}
export class WindowHost extends Context.Service<WindowHost, WindowHostDefinition>()("bark/WindowHost") {}
export interface UiHostDefinition {
	/**
	 * A view for the browser's own UI: transparent, with the UI's bridge, in the UI's own session. It stays
	 * on the UI's document: it cannot be navigated away, opens no windows, and a link dropped on it does
	 * not load there.
	 */
	readonly createUiView: () => View
	/** Loads the UI's build in the UI's view, as the page `query` names, or the sidebar without one. */
	readonly loadUi: (view: View, query?: Readonly<Record<string, string>>) => void
	/** Serves `scheme:` URLs to the UI's views. */
	readonly serveUi: (scheme: string, handler: (request: Request) => Effect.Effect<Response>) => void
	/** What pages' preloads send on `channel`. */
	readonly messages: (channel: string) => Stream.Stream<PageMessage>
}
export class UiHost extends Context.Service<UiHost, UiHostDefinition>()("bark/UiHost") {}
export class Engine extends Context.Service<Engine, EngineDefinition>()("bark/Engine") {}

/**
 * Handles each of the stream's events in order until it ends. A handler that throws costs that one event,
 * logged, as an exception in an engine's listener would: the events after it are still handled.
 */
export const forEachEvent = <A, E, R>(
	events: Stream.Stream<A, E, R>,
	handle: (event: A) => Effect.Effect<void>,
	what: string,
) =>
	Stream.runForEach(events, (event) =>
		handle(event).pipe(Effect.catchDefect((defect) => Effect.logError(`${what} failed`, defect))),
	)
