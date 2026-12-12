/**
 * Chromium, by way of Electron, as the browser's `Engine`: `BaseWindow`s, `WebContentsView`s and their
 * `WebContents` (`pages.ts`), persistent `session`s with Chrome extensions (`electron-chrome-extensions`)
 * and the Chrome Web Store (`electron-chrome-web-store`), and the preloads that bridge the UI's pages
 * (`preload.ts`) and tell the browser of a page's media (`media-preload.ts`).
 */
import { privatePartition, profilePartition } from "./partition.ts"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { Cause, Effect, FiberSet, FileSystem, Layer, Match, Option, Queue, Schema, Stream } from "effect"
import {
	app,
	BaseWindow,
	BrowserWindow,
	type BaseWindowConstructorOptions,
	components,
	desktopCapturer,
	type DownloadItem,
	ipcMain,
	nativeImage,
	type MenuItem as ElectronMenuItem,
	session as electronSession,
	type Session as ElectronSession,
	webContents,
	WebContentsView,
} from "electron"
import { ElectronChromeExtensions } from "electron-chrome-extensions"
import {
	installChromeWebStore,
	installExtension,
	loadAllExtensions,
	uninstallExtension,
} from "electron-chrome-web-store"
import { existsSync, readFileSync } from "node:fs"
import { release } from "node:os"
import { join } from "node:path"
import { Asked, appNameOf, appSchemeOf, askedFor } from "../../permissions.ts"
import { makeIsUiDocument } from "../../ui-document.ts"
import { manifestIcon } from "../../extension-manifest.ts"
import { NAVIGATIONS, withClientHints } from "../../client-hints.ts"
import { chromeUserAgent } from "../../user-agent.ts"
import { MenuItem } from "@bark/engine/desktop"
import { floatPictureInPicture } from "./floating-pip.ts"
import { quitUnderway } from "./quitting.ts"
import { WIDGET_URL, type WindowTranslucency } from "@bark/protocol"
import {
	CaptureFailed,
	type CertificateHandlers,
	type Download,
	DownloadEvent,
	Engine,
	WindowHost,
	UiHost,
	ExtensionInstallFailed,
	type ExtensionPopup,
	type Extensions,
	type HostWindow,
	type ScriptHost,
	type Page,
	type PageMessage,
	type ProcessGone,
	type Session,
	SessionFailed,
	type SessionHandlers,
	type SessionOptions,
	type View,
	WindowEvent,
	type WindowOptions,
} from "@bark/engine"
import { Channel, type TabActivity } from "@bark/protocol/channels"
import {
	hostOf,
	knownPage,
	nativeContents,
	nativeView,
	nativeWindow,
	registerView,
	registerWindow,
	viewOf,
} from "./natives.ts"
import { installAsking } from "./extension-install.ts"
import { extensionOfUrl, makeExtensionLogs, workerLevel } from "./extension-logs.ts"
import { nativeMenuParams, pageOf } from "./pages.ts"

/** What the Web Store calls before its button installs an extension; the package does not export its type. */
type BeforeInstall = NonNullable<NonNullable<Parameters<typeof installChromeWebStore>[0]>["beforeInstall"]>

/**
 * The dev server the UI loads from while it is worked on (`BARK_UI_URL`). A released Bark always loads its
 * own: the UI's pages can drive the whole browser, so nothing outside the app may say where they come from.
 */
const UI_URL = app.isPackaged ? undefined : process.env.BARK_UI_URL
const UI_FILE = join(import.meta.dirname, "../../ui/dist/index.html")
const PRELOAD = join(import.meta.dirname, "preload.cjs")
/** Every tab's frames tell the browser what their media is doing (`media-preload.ts`). */
const MEDIA_PRELOAD = join(import.meta.dirname, "media-preload.cjs")
const EXTENSION_PRELOAD = join(import.meta.dirname, "extension-preload.cjs")
/** How long a Web Bluetooth request scans before the devices found are offered. */
const BLUETOOTH_SCAN_MS = 2_000

/**
 * The keychain group Touch ID passkeys are kept in: Bark's team and bundle id, as the
 * `keychain-access-groups` entitlement `scripts/pack-mac.sh` signs Bark.app with names it.
 */
const WEBAUTHN_KEYCHAIN_GROUP = "S6GNBR7Z39.dev.bark.browser.webauthn"
/** The bridge agents' scripts call the browser through (`code-preload.ts`). */
const CODE_PRELOAD = join(import.meta.dirname, "code-preload.cjs")

/**
 * Logs why getting an answer for Electron failed. Electron waits on the answer, so the caller then
 * answers with a refusal.
 */
const logFailure = (what: string) => (cause: Cause.Cause<unknown>) =>
	Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(`${what} failed`, cause)

/** Whether a URL is the UI's own document (`ui-document.ts`). */
const isUiDocument = makeIsUiDocument(UI_URL, UI_FILE)

/** The UI's views, whose messages may be the UI's (`messages`). */
const uiViews = new WeakSet<Electron.WebContents>()

/**
 * Keeps a UI view on the UI's document. Its pages have the bridge that drives the browser, so nothing
 * may take it elsewhere: not a link or a drop (a renderer's navigation), a redirect, a frame, or a window
 * it opens, which would get the bridge too. The UI has no links of its own to open.
 */
const guardUi = (contents: Electron.WebContents) => {
	uiViews.add(contents)
	const stay = (event: { readonly url: string; preventDefault: () => void }) => {
		if (!isUiDocument(event.url)) event.preventDefault()
	}
	contents.on("will-navigate", stay)
	contents.on("will-frame-navigate", (event) => {
		if (event.isMainFrame) return stay(event)
		if (event.url !== WIDGET_URL || event.initiator !== contents.mainFrame) event.preventDefault()
	})
	contents.on("will-redirect", stay)
	contents.setWindowOpenHandler(() => ({ action: "deny" }))
}

/** What the extensions library's `browser-action-popup-created` event carries that is used. */
const CreatedPopup = Schema.Struct({
	extensionId: Schema.String,
	browserWindow: Schema.instanceOf(BrowserWindow),
})
const decodeCreatedPopup = Schema.decodeUnknownOption(CreatedPopup)

/** Who asks to connect a device, as a chooser names them: the frame's host, or "This page". */
const askerOf = (url: string | undefined) =>
	url !== undefined && URL.canParse(url) && new URL(url).host !== "" ? new URL(url).host : "This page"

/** Windows 11 22H2 (build 22621) is the first to draw a system backdrop, acrylic, behind a window. */
const windowsBackdrop = process.platform === "win32" && Number(release().split(".")[2] ?? "0") >= 22621

/**
 * Where the window's clear parts can show the desktop: macOS always (its sidebar vibrancy), Windows 11 by
 * its acrylic backdrop, which comes and goes, and Linux only in a window made transparent as it opened.
 */
const translucencyOf = (linuxTransparent: boolean): WindowTranslucency =>
	Match.value(process.platform).pipe(
		Match.when("darwin", (): WindowTranslucency => "Live"),
		Match.when("win32", (): WindowTranslucency => (windowsBackdrop ? "Live" : "Unsupported")),
		Match.orElse((): WindowTranslucency => (linuxTransparent ? "Live" : "AfterRestart")),
	)

const windowOf = (
	window: BaseWindow,
	linuxTransparent: boolean,
	buttons: WindowOptions["buttons"],
): HostWindow => {
	let buttonsOffset = 0
	let buttonsVisible: boolean | undefined
	const translucency = translucencyOf(linuxTransparent)
	const guards: Array<() => boolean> = []
	const closing: Array<() => void> = []
	window.on("close", (event) => {
		if (!quitUnderway() && !guards.every((guard) => guard())) return event.preventDefault()
		for (const listener of closing) listener()
	})
	const resizing: Array<() => void> = []
	window.on("resize", () => {
		for (const listener of resizing) listener()
	})
	const events = Stream.callback<WindowEvent>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const emit = (event: WindowEvent) => () => void Queue.offerUnsafe(queue, event)
				const listening: Array<[string, () => void]> = [
					["maximize", emit(WindowEvent.Maximized())],
					["focus", emit(WindowEvent.Focused())],
					["blur", emit(WindowEvent.Blurred())],
					["minimize", emit(WindowEvent.Minimized())],
					["hide", emit(WindowEvent.Hidden())],
					["enter-full-screen", emit(WindowEvent.EnteredFullScreen())],
					["leave-full-screen", emit(WindowEvent.LeftFullScreen())],
					[
						"closed",
						() => {
							Queue.offerUnsafe(queue, WindowEvent.Closed())
							Queue.endUnsafe(queue)
						},
					],
				]
				// SAFETY: none of these listeners reads the arguments Electron gives its event.
				for (const [name, listener] of listening) window.on(name as "closed", listener)
				return listening
			}),
			(listening) =>
				Effect.sync(() => {
					// SAFETY: as above.
					for (const [name, listener] of listening) window.off(name as "closed", listener)
				}),
		),
	)
	const host: HostWindow = {
		events,
		guardClose: (guard) => void guards.push(guard),
		beforeClose: (listener) => void closing.push(listener),
		onResize: (listener) => void resizing.push(listener),
		addView: (view, index) => {
			const native = nativeView(view)
			const children = window.contentView.children
			const at = children.indexOf(native)
			// Adding a view again moves it in the native view tree, which costs the main thread a few
			// milliseconds even when nothing moves: one already there is left alone.
			if (at !== -1 && at === (index ?? children.length - 1)) return
			// On top is `addChildView` with no index at all: Electron reads an `undefined` one as 0, the bottom.
			if (index === undefined) window.contentView.addChildView(native)
			else window.contentView.addChildView(native, index)
		},
		removeView: (view) => window.contentView.removeChildView(nativeView(view)),
		views: () =>
			window.contentView.children.flatMap((child) => {
				const view = viewOf(child)
				return view === undefined ? [] : [view]
			}),
		contentSize: () => {
			const { width, height } = window.getContentBounds()
			return { width, height }
		},
		contentBounds: () => window.getContentBounds(),
		setContentBounds: (bounds) => window.setContentBounds(bounds),
		isMinimized: () => window.isMinimized(),
		isFullScreen: () => window.isFullScreen(),
		setFullScreen: (fullScreen) => window.setFullScreen(fullScreen),
		setWindowButtons: (visible, offsetX) => {
			if (process.platform !== "darwin" || (buttonsVisible === visible && offsetX === buttonsOffset))
				return
			buttonsVisible = visible
			if (offsetX !== buttonsOffset) {
				buttonsOffset = offsetX
				window.setWindowButtonPosition({ x: buttons.x + offsetX, y: buttons.y })
			}
			window.setWindowButtonVisibility(visible)
		},
		setTranslucent: (translucent) => {
			if (windowsBackdrop) window.setBackgroundMaterial(translucent ? "acrylic" : "none")
		},
		translucency: () => translucency,
		minimize: () => window.minimize(),
		toggleMaximized: () => (window.isMaximized() ? window.unmaximize() : window.maximize()),
		// Electron's bar: -1 hides it, more than 1 is indeterminate.
		setProgress: (progress) =>
			window.setProgressBar(
				Match.value(progress).pipe(
					Match.when(null, () => -1),
					Match.when("Indeterminate", () => 2),
					Match.orElse((fraction) => fraction),
				),
			),
		show: () => window.show(),
		showInactive: () => window.showInactive(),
		focus: () => window.focus(),
		activate: () => {
			if (window.isMinimized()) window.restore()
			window.show()
			// The player is a non-activating panel (`floating-pip.mm`), so Bark is not the active app when
			// its button is clicked, and macOS lets a window's own focus pass over it: Bark takes it.
			if (process.platform === "darwin") app.focus({ steal: true })
			window.focus()
		},
		close: () => window.close(),
		isDestroyed: () => window.isDestroyed(),
		isVisible: () => window.isVisible(),
	}
	registerWindow(host, window)
	return host
}

/**
 * Off macOS there are no traffic lights. A window that draws its own buttons (`drawsButtons`) has none
 * from the system; any other gets the system's minimize, maximize and close over its top right. Either
 * way the menu bar stays out of the way (its accelerators still work).
 */
const systemButtons = (drawsButtons: boolean): BaseWindowConstructorOptions => {
	if (process.platform === "darwin") return { titleBarStyle: "hiddenInset" }
	if (drawsButtons) return { titleBarStyle: "hidden", autoHideMenuBar: true }
	return {
		titleBarStyle: "hidden",
		titleBarOverlay: { color: "#00000000", height: 36 },
		autoHideMenuBar: true,
	}
}

const createWindow = (options: WindowOptions) => {
	const translucent = options.translucent === true
	const linuxTransparent = process.platform === "linux" && translucent
	const settings: BaseWindowConstructorOptions = {
		...systemButtons(options.drawsButtons ?? false),
		width: options.size.width,
		height: options.size.height,
		minWidth: options.minimumSize.width,
		minHeight: options.minimumSize.height,
		center: options.center ?? false,
		fullscreenable: options.fullScreenable ?? true,
		trafficLightPosition: options.buttons,
		vibrancy: "sidebar",
		visualEffectState: "followWindow",
		show: false,
	}
	if (linuxTransparent) {
		settings.transparent = true
		settings.backgroundColor = "#00000000"
	}
	if (windowsBackdrop && translucent) settings.backgroundMaterial = "acrylic"
	return windowOf(new BaseWindow(settings), linuxTransparent, options.buttons)
}

const viewFor = (native: WebContentsView): View => {
	const view: View = {
		ready: Effect.void,
		page: pageOf(native.webContents),
		setBounds: (bounds) => native.setBounds(bounds),
		setVisible: (visible) => native.setVisible(visible),
		setBorderRadius: (radius) => native.setBorderRadius(radius),
		setBackgroundColor: (color) => native.setBackgroundColor(color),
		captureTop: (height) =>
			Effect.suspend(() => {
				const { width } = native.getBounds()
				if (width <= 0 || native.webContents.isDestroyed()) return Effect.succeedNone
				return Effect.tryPromise({
					try: () => native.webContents.capturePage({ x: 0, y: 0, width, height }),
					catch: (cause) => new CaptureFailed({ cause }),
				}).pipe(
					Effect.map((image) =>
						image.isEmpty() ? Option.none() : Option.some(new Uint8Array(image.toBitmap())),
					),
				)
			}),
	}
	registerView(view, native)
	return view
}

/** The Electron menu item an extension gave, as the desktop's. */
const menuItemOf = (item: ElectronMenuItem): MenuItem => {
	if (item.type === "separator") return MenuItem.Separator()
	const icon = item.icon
	const png =
		icon === undefined || icon === null || typeof icon === "string" || icon.isEmpty()
			? undefined
			: new Uint8Array(icon.toPNG())
	// An extension with several items has them under one carrying its icon.
	if (item.submenu !== undefined && item.submenu !== null) {
		const submenu = {
			label: item.label,
			enabled: item.enabled,
			items: item.submenu.items.map(menuItemOf),
		}
		return png === undefined ? MenuItem.Submenu(submenu) : MenuItem.Submenu({ ...submenu, icon: png })
	}
	const action = {
		label: item.label,
		enabled: item.enabled,
		// The extensions' items ignore what Electron passes their clicks.
		run: () => void item.click(),
	}
	return png === undefined ? MenuItem.Action(action) : MenuItem.Action({ ...action, icon: png })
}

/** The engine's download for Electron's `DownloadItem`. */
const downloadOf = (item: DownloadItem, contents: Electron.WebContents | null): Download => ({
	page: contents === null ? undefined : pageOf(contents),
	url: item.getURL(),
	suggestedName: item.getFilename(),
	events: Stream.callback<DownloadEvent>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const updated = () => void Queue.offerUnsafe(queue, DownloadEvent.Updated())
				const done = (_event: Electron.Event, state: "completed" | "cancelled" | "interrupted") => {
					Queue.offerUnsafe(
						queue,
						DownloadEvent.Done({
							state:
								state === "completed"
									? "Completed"
									: state === "cancelled"
										? "Cancelled"
										: "Interrupted",
						}),
					)
					Queue.endUnsafe(queue)
				}
				item.on("updated", updated)
				item.once("done", done)
				return { updated, done }
			}),
			({ updated, done }) =>
				Effect.sync(() => {
					item.off("updated", updated)
					item.off("done", done)
				}),
		),
	),
	saveTo: (path) => item.setSavePath(path),
	state: () => {
		const state = item.getState()
		return state === "completed"
			? "Completed"
			: state === "cancelled"
				? "Cancelled"
				: state === "interrupted"
					? "Interrupted"
					: item.isPaused()
						? "Paused"
						: "Progressing"
	},
	receivedBytes: () => item.getReceivedBytes(),
	totalBytes: () => item.getTotalBytes(),
	pause: () => item.pause(),
	resume: () => item.resume(),
	cancel: () => item.cancel(),
})

/** Each session's handlers, for the pages made in it (`createPageView`). */
const sessions = new WeakMap<
	Session,
	{
		readonly native: ElectronSession
		readonly handlers: SessionHandlers
		readonly runFork: <A, E>(effect: Effect.Effect<A, E>, options?: { signal: AbortSignal }) => unknown
	}
>()

/** The session's Electron one: every session here was made by `createSession`. */
const sessionOf = (session: Session) => {
	const found = sessions.get(session)
	if (found === undefined) throw new Error("Not an Electron session")
	return found
}

const nativeSession = (session: Session) => sessionOf(session).native

const createSession = (fs: FileSystem.FileSystem) => (options: SessionOptions, handlers: SessionHandlers) =>
	Effect.gen(function* () {
		const runFork = yield* FiberSet.makeRuntime()
		const partition =
			options.storage === "Memory"
				? privatePartition(options.profile)
				: profilePartition(options.profile)
		const native = electronSession.fromPartition(partition)
		// Electron retains the native partition beyond the profile's lifetime.
		const removers: Array<() => void> = []
		const preloads: string[] = []
		const listen = <T extends NodeJS.EventEmitter>(target: T): T["on"] => {
			const register = (event: string | symbol, listener: Parameters<NodeJS.EventEmitter["on"]>[1]) => {
				target.on(event, listener)
				removers.push(() => target.off(event, listener))
				return target
			}
			return register
		}
		const onSession = listen(native)
		const onWorker = listen(native.serviceWorkers)
		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				for (const remove of removers) remove()
				for (const preload of preloads) native.unregisterPreloadScript(preload)
				native.webRequest.onBeforeSendHeaders(null)
				native.setPermissionRequestHandler(null)
				native.setPermissionCheckHandler(null)
				native.setDisplayMediaRequestHandler(null)
				native.setBluetoothPairingHandler(null)
				tabActivities.delete(native)
			}),
		)
		native.setUserAgent(chromeUserAgent(native.getUserAgent()))
		const major = Number.parseInt(process.versions.chrome, 10)
		native.webRequest.onBeforeSendHeaders(NAVIGATIONS, (details, callback) =>
			callback({
				requestHeaders: withClientHints(details.url, details.requestHeaders, major, process.platform),
			}),
		)
		preloads.push(native.registerPreloadScript({ type: "frame", filePath: MEDIA_PRELOAD }))

		/** The window each tab was added in, which the extensions are told it is in. */
		const windowsOfTabs = new WeakMap<Page, BaseWindow>()
		let lastWindow: BaseWindow | undefined
		const library = new ElectronChromeExtensions({
			session: native,
			createTab: (details) => {
				const page = handlers.extensions.createTab(
					details.url ?? "about:blank",
					details.active !== false,
				)
				const window = windowsOfTabs.get(page) ?? lastWindow ?? BaseWindow.getAllWindows()[0]
				return window === undefined
					? Promise.reject(new Error("No window to open the tab in"))
					: Promise.resolve([nativeContents(page), window])
			},
			// The library also calls this back when told which of a background profile's tabs is active.
			selectTab: (contents) => handlers.extensions.selectTab(pageOf(contents)),
			removeTab: (contents) => handlers.extensions.removeTab(pageOf(contents)),
			createWindow: (details) => {
				handlers.extensions.createWindow(details.url === undefined ? [] : [details.url].flat())
				const window = lastWindow ?? BaseWindow.getAllWindows()[0]
				return window === undefined
					? Promise.reject(new Error("No window to open the tabs in"))
					: Promise.resolve(window)
			},
			// The library calls no tab highlighted and every tab selected. Bark's windows select one tab at a
			// time, so both are whether it is the active one: read when the details are sent, since the library
			// changes `active` in the details it keeps when another tab is selected.
			assignTabDetails: (details) => {
				for (const key of ["highlighted", "selected"])
					Object.defineProperty(details, key, {
						get: () => details.active,
						configurable: true,
						enumerable: true,
					})
			},
		})
		// After the library, which registers its own preload: Bark's mends the `chrome.tabs` the library's puts
		// in, and preloads run in the order they were registered.
		preloads.push(native.registerPreloadScript({ type: "frame", filePath: EXTENSION_PRELOAD }))
		preloads.push(native.registerPreloadScript({ type: "service-worker", filePath: EXTENSION_PRELOAD }))

		// The preload asks whether a message's tab is the active one of its window, and which window: the tab
		// each window shows is the one it was last told was selected.
		const selectedOfWindows = new WeakMap<BaseWindow, Page>()
		tabActivities.set(native, (tabId) => {
			const contents = webContents.fromId(tabId)
			const page = contents === undefined ? undefined : knownPage(contents)
			const window = page === undefined ? undefined : windowsOfTabs.get(page)
			return window === undefined || window.isDestroyed()
				? UNKNOWN_TAB
				: { active: selectedOfWindows.get(window) === page, windowId: window.id }
		})
		const answeredWorkers = new WeakSet<Electron.ServiceWorkerMain>()
		onWorker("running-status-changed", ({ runningStatus, versionId }) => {
			if (runningStatus !== "starting") return
			const worker = native.serviceWorkers.getWorkerFromVersionID(versionId)
			if (
				worker === undefined ||
				!worker.scope.startsWith("chrome-extension://") ||
				answeredWorkers.has(worker)
			)
				return
			answeredWorkers.add(worker)
			worker.ipc.on(Channel.tabActivity, (event, tabId: unknown) =>
				answerTabActivity(event, native, tabId),
			)
		})

		// What the extensions log is kept from now on: their workers', their pages', and their content scripts'
		// in any page, which say they are theirs by the script's URL.
		const extensionLogs = makeExtensionLogs()
		onWorker("console-message", (_event, { versionId, level, message, sourceUrl, lineNumber }) => {
			const scope = native.serviceWorkers.getAllRunning()[versionId]?.scope ?? ""
			const id = extensionOfUrl(scope) ?? extensionOfUrl(sourceUrl)
			if (id !== undefined)
				extensionLogs.add(id, {
					level: workerLevel(level),
					context: "worker",
					source: sourceUrl,
					line: lineNumber,
					message,
				})
		})
		const heardPage = (_event: Electron.Event, contents: Electron.WebContents) => {
			if (contents.session !== native) return
			contents.on("console-message", ({ level, message, lineNumber, sourceId }) => {
				const ownPage = extensionOfUrl(contents.getURL())
				const id = ownPage ?? extensionOfUrl(sourceId)
				if (id !== undefined)
					extensionLogs.add(id, {
						level: consoleLevel(level),
						context: ownPage === undefined ? "content-script" : "page",
						source: sourceId,
						line: lineNumber,
						message,
					})
			})
		}
		yield* Effect.acquireRelease(
			Effect.sync(() => app.on("web-contents-created", heardPage)),
			() => Effect.sync(() => app.off("web-contents-created", heardPage)),
		)

		const extensionsPath = options.extensionsPath
		const extensions: Extensions = {
			provider: (provider) => {
				if (provider !== "1password") return undefined
				const id = "aeblfdkhhhdcdjpifhhbdiojplfjncoa"
				return {
					id,
					setupPage: `chrome-extension://${id}/app/app.html#/page/welcome`,
					helpUrl: "https://support.1password.com/additional-browsers/",
				}
			},
			activate: (ui, action) =>
				ui
					.run(
						"window.browserAction.activate(" +
							JSON.stringify(partition) +
							"," +
							JSON.stringify({
								eventType: action.menu ? "contextmenu" : "click",
								extensionId: action.id,
								tabId: -1,
								alignment: action.alignment,
								anchorRect: action.anchor,
							}) +
							")",
					)
					.pipe(Effect.asVoid),
			list: () =>
				native.extensions.getAllExtensions().map(({ id, name, version }) => ({ id, name, version })),
			has: (id) => native.extensions.getExtension(id) !== null,
			icon: (id, size) => {
				const extension = native.extensions.getExtension(id)
				const file = extension === null ? null : manifestIcon(extension.manifest, size)
				if (extension === null || file === null) return undefined
				const image = nativeImage.createFromPath(join(extension.path, file))
				if (image.isEmpty()) return undefined
				const { width } = image.getSize()
				return new Uint8Array(
					(width > size ? image.resize({ width: size, quality: "best" }) : image).toPNG(),
				)
			},
			install: (id, options) =>
				options?.ask === true
					? installAsking(fs, native, id, extensionsPath, handlers.extensions.approveInstall)
					: Effect.tryPromise({
							try: () =>
								installExtension(
									id,
									extensionsPath === undefined
										? { session: native }
										: { session: native, extensionsPath },
								),
							catch: (cause) => new ExtensionInstallFailed({ id, cause }),
						}).pipe(Effect.as(true)),
			// The store's uninstall deletes the extension's files too, so it does not load again at the next
			// launch; an extension it did not install (one loaded from elsewhere) is only unloaded.
			uninstall: (id) =>
				void uninstallExtension(
					id,
					extensionsPath === undefined ? { session: native } : { session: native, extensionsPath },
				).catch(() => native.extensions.removeExtension(id)),
			changes: Stream.callback<void>((queue) =>
				Effect.acquireRelease(
					Effect.sync(() => {
						const changed = () => void Queue.offerUnsafe(queue, undefined)
						native.extensions.on("extension-loaded", changed)
						native.extensions.on("extension-unloaded", changed)
						return changed
					}),
					(changed) =>
						Effect.sync(() => {
							native.extensions.off("extension-loaded", changed)
							native.extensions.off("extension-unloaded", changed)
						}),
				),
			),
			tabAdded: (page, host) => {
				const window = nativeWindow(host)
				windowsOfTabs.set(page, window)
				lastWindow = window
				// SAFETY: the library types the window it is given as a BrowserWindow, and reads only what a
				// BaseWindow has.
				library.addTab(nativeContents(page), window as Electron.BrowserWindow)
			},
			tabSelected: (page) => {
				const window = windowsOfTabs.get(page)
				if (window !== undefined) selectedOfWindows.set(window, page)
				library.selectTab(nativeContents(page))
			},
			tabRemoved: (page) => {
				// A destroyed page the extensions already dropped in their own `destroyed`, and they refuse one.
				const contents = nativeContents(page)
				if (!contents.isDestroyed()) library.removeTab(contents)
			},
			popups: Stream.callback<ExtensionPopup>((queue) =>
				Effect.acquireRelease(
					Effect.sync(() => {
						// BOUNDARY: the library's event hands over its popup untyped; only what is used is decoded.
						const created = (popup: unknown) => {
							const decoded = decodeCreatedPopup(popup)
							if (Option.isNone(decoded)) return
							const { extensionId, browserWindow } = decoded.value
							if (browserWindow.isDestroyed()) return
							const page = pageOf(browserWindow.webContents)
							Queue.offerUnsafe(queue, {
								extension: extensionId,
								page,
								// The library's only listener here closes the popup; with it gone, the popup stays
								// when the focus moves elsewhere.
								hold: () => void browserWindow.removeAllListeners("blur"),
								close: () => {
									if (!browserWindow.isDestroyed()) browserWindow.close()
								},
								isOpen: () => !browserWindow.isDestroyed(),
							})
						}
						library.on("browser-action-popup-created", created)
						return created
					}),
					(created) => Effect.sync(() => library.off("browser-action-popup-created", created)),
				),
			),
			menuItems: (page, request) => {
				const params = nativeMenuParams(request)
				return params === undefined
					? []
					: library.getContextMenuItems(nativeContents(page), params).map(menuItemOf)
			},
			logs: extensionLogs.since,
		}

		onSession("will-download", (_event, item, contents) =>
			// BOUNDARY: Electron types it as always there, but a download the session starts has none.
			handlers.download(downloadOf(item, (contents as Electron.WebContents | null) ?? null)),
		)
		/** The manifest permissions of the extension whose page is at `url`, or none for any other page. */
		const extensionPermissionsOf = (url: string): ReadonlyArray<string> => {
			if (!URL.canParse(url)) return []
			const { protocol, host } = new URL(url)
			if (protocol !== "chrome-extension:") return []
			const permissions: unknown = native.extensions.getExtension(host)?.manifest.permissions
			// BOUNDARY: the manifest is the extension's own JSON; only its strings are read.
			return Array.isArray(permissions)
				? permissions.filter((each): each is string => typeof each === "string")
				: []
		}
		native.setPermissionRequestHandler((contents, permission, callback, details) => {
			const externalUrl = "externalURL" in details ? details.externalURL : undefined
			const asked = askedFor(permission, {
				mediaTypes: "mediaTypes" in details ? (details.mediaTypes ?? []) : [],
				externalUrl,
				extensionPermissions: extensionPermissionsOf(details.requestingUrl),
			})
			const scheme = appSchemeOf(externalUrl)
			Asked.$match(asked, {
				Granted: () => callback(true),
				Refused: () => callback(false),
				Site: ({ permissions }) =>
					runFork(
						handlers
							.requestPermission({
								page: pageOf(contents),
								requestingUrl: details.requestingUrl,
								mainFrame: details.isMainFrame,
								permissions,
								link:
									externalUrl === undefined || scheme === null
										? null
										: {
												scheme,
												app: appNameOf(
													app.getApplicationNameForProtocol(externalUrl),
												),
											},
							})
							.pipe(
								Effect.tapCause(logFailure("A permission request")),
								Effect.catchCause(() => Effect.succeed(false)),
								Effect.map(callback),
							),
					),
			})
		})
		native.setPermissionCheckHandler((contents, permission, requestingOrigin, { mediaType }) =>
			Asked.$match(
				askedFor(permission, {
					mediaTypes: mediaType === undefined ? [] : [mediaType],
					extensionPermissions: extensionPermissionsOf(requestingOrigin),
				}),
				{
					Granted: () => true,
					Refused: () => false,
					Site: ({ permissions }) =>
						handlers.checkPermission({
							page: contents === null ? undefined : pageOf(contents),
							requestingOrigin,
							permissions,
						}),
				},
			),
		)
		/**
		 * Screen sharing (`getDisplayMedia`), which Electron refuses without a handler. On macOS 15 and later
		 * the system's own picker chooses what is shared and this is not called.
		 */
		native.setDisplayMediaRequestHandler(
			(request, reply) => {
				// Answered once: a reply that throws is not answered again as a refusal.
				let replied = false
				const callback = (streams: Electron.Streams | null) => {
					if (replied) return
					replied = true
					reply(streams)
				}
				runFork(
					Effect.gen(function* () {
						const sources = yield* Effect.promise(() =>
							desktopCapturer.getSources({
								types: ["screen", "window"],
								thumbnailSize: { width: 0, height: 0 },
							}),
						)
						const asChoice = ({ id, name }: { id: string; name: string }) => ({ id, label: name })
						const chosen = yield* handlers.chooseDisplay({
							screens: sources
								.filter((source) => source.id.startsWith("screen:"))
								.map(asChoice),
							windows: sources
								.filter((source) => !source.id.startsWith("screen:"))
								.map(asChoice),
						})
						const video = sources.find((source) => Option.contains(chosen, source.id))
						// System audio comes along where Chromium can capture it (Windows).
						if (video === undefined) return callback(null)
						callback(
							request.audioRequested && process.platform === "win32"
								? { video, audio: "loopback" }
								: { video },
						)
					}).pipe(
						Effect.tapCause(logFailure("Choosing a screen to share")),
						Effect.catchCause(() => Effect.sync(() => callback(null))),
					),
				)
			},
			{ useSystemPicker: true },
		)
		const chooseDevice = (
			kind: "Hid" | "Usb" | "Serial" | "Passkey",
			url: string | undefined,
			devices: ReadonlyArray<{ id: string; label: string }>,
			answer: (id: string | undefined) => void,
		) =>
			void runFork(
				handlers.chooseDevice({ kind, asker: askerOf(url), devices }).pipe(
					Effect.map((chosen) => answer(Option.getOrUndefined(chosen))),
					Effect.tapCause(logFailure("Choosing a device")),
					Effect.catchCause(() => Effect.sync(() => answer(undefined))),
				),
			)
		onSession("select-hid-device", (event, { deviceList, frame }, callback) => {
			event.preventDefault()
			chooseDevice(
				"Hid",
				frame?.url,
				deviceList.map(({ deviceId, name }) => ({ id: deviceId, label: name })),
				(id) => callback(id ?? null),
			)
		})
		onSession("select-usb-device", (event, { deviceList, frame }, callback) => {
			event.preventDefault()
			chooseDevice(
				"Usb",
				frame?.url,
				deviceList.map((device) => ({
					id: device.deviceId,
					label: [device.manufacturerName, device.productName]
						.filter((part) => part !== undefined && part !== "")
						.join(" "),
				})),
				callback,
			)
		})
		onSession("select-serial-port", (event, portList, contents, callback) => {
			event.preventDefault()
			chooseDevice(
				"Serial",
				contents.getURL(),
				portList.map(({ portId, portName, displayName }) => ({
					id: portId,
					label: displayName ?? portName,
				})),
				(id) => callback(id ?? ""),
			)
		})
		/**
		 * Which of a site's Touch ID passkeys to sign in with. Electron cancels a sign-in that finds a passkey
		 * when nothing answers this, even when only one passkey is found, so one is chosen without asking.
		 */
		onSession("select-webauthn-account", (event, { relyingPartyId, accounts, frame }, callback) => {
			event.preventDefault()
			const [only] = accounts
			if (accounts.length === 1 && only !== undefined) return callback(only.credentialId)
			chooseDevice(
				"Passkey",
				frame?.url ?? `https://${relyingPartyId}`,
				accounts.map(({ credentialId, name, displayName }) => ({
					id: credentialId,
					label: name ?? displayName ?? "Passkey",
				})),
				(id) => callback(id ?? null),
			)
		})
		/**
		 * Pairing a Bluetooth device on Windows and Linux (macOS pairs on its own). A device that wants a PIN
		 * typed in is not paired: there is nowhere to type it.
		 */
		native.setBluetoothPairingHandler(({ pairingKind, pin }, callback) => {
			if (pairingKind === "providePin") return callback({ confirmed: false })
			runFork(
				handlers.confirmPairing(pairingKind === "confirmPin" ? pin : undefined).pipe(
					Effect.tapCause(logFailure("Bluetooth pairing")),
					Effect.catchCause(() => Effect.succeed(false)),
					Effect.map((confirmed) => callback({ confirmed })),
				),
			)
		})

		const session: Session = {
			profile: options.profile,
			extensions,
			ready: Effect.gen(function* () {
				const runPromise = Effect.runPromiseWith(yield* Effect.context<never>())
				// The store's "Add to Chrome" asks first, as Chrome does, with what the extension can do.
				const beforeInstall: BeforeInstall = ({ id, localizedName, manifest }) =>
					runPromise(
						handlers.extensions
							.approveInstall({ id, name: localizedName, manifest })
							.pipe(Effect.map((allowed) => ({ action: allowed ? "allow" : "deny" }))),
					)
				const borrowed = options.borrowedExtensionsPath
				// The updater writes an update next to the version it replaces, which for a borrowed
				// extension is in the other session's folder.
				const autoUpdate = borrowed === undefined
				// A session whose store or extensions fail to load still browses: the failure is logged.
				yield* Effect.tryPromise({
					try: () =>
						installChromeWebStore(
							extensionsPath === undefined
								? { session: native, beforeInstall, autoUpdate }
								: { session: native, extensionsPath, beforeInstall, autoUpdate },
						),
					catch: (cause) => new SessionFailed({ cause }),
				}).pipe(
					Effect.catch((error) =>
						Effect.logError("The Chrome Web Store could not be set up", error.cause),
					),
				)
				if (borrowed !== undefined)
					yield* Effect.tryPromise({
						try: () => loadAllExtensions(native, borrowed),
						catch: (cause) => new SessionFailed({ cause }),
					}).pipe(
						Effect.catch((error) =>
							Effect.logError("The borrowed extensions could not be loaded", error.cause),
						),
					)
				for (const id of options.preinstall) {
					if (extensions.has(id)) continue
					yield* extensions.install(id).pipe(
						// Without its id, which the logs never carry (`usage.ts`), and the error's own
						// that says it again.
						Effect.catch((error) =>
							Effect.logWarning("Could not install a preinstalled extension", error.cause),
						),
					)
				}
			}),
			clearData: (origin) =>
				Effect.tryPromise({
					try: () => native.clearStorageData(origin === undefined ? undefined : { origin }),
					catch: (cause) => new SessionFailed({ cause }),
				}),
			clearSiteData: Effect.tryPromise({
				try: () => {
					// Storage is kept by origin, so the extensions' is left out by theirs. Chromium filters
					// cookies by site rather than origin, so they are cleared in a call of their own.
					const storage: Electron.ClearDataOptions = {
						dataTypes: [
							"backgroundFetch",
							"fileSystems",
							"indexedDB",
							"localStorage",
							"serviceWorkers",
							"webSQL",
						],
					}
					const keep = extensions.list().map(({ id }) => "chrome-extension://" + id)
					if (keep.length > 0) storage.excludeOrigins = [...keep]
					return Promise.all([
						native.clearData({ dataTypes: ["cookies"] }),
						native.clearData(storage),
					])
				},
				catch: (cause) => new SessionFailed({ cause }),
			}),
			clearCache: Effect.tryPromise({
				try: () => native.clearCache(),
				catch: (cause) => new SessionFailed({ cause }),
			}),
			setCookie: (cookie) =>
				Effect.tryPromise({
					try: () => native.cookies.set(cookie),
					catch: (cause) => new SessionFailed({ cause }),
				}),
			download: (url) => native.downloadURL(url),
			fetch: (url) =>
				Effect.tryPromise({
					try: () => native.fetch(url),
					catch: (cause) => new SessionFailed({ cause }),
				}),
		}
		sessions.set(session, { native, handlers, runFork })
		yield* Effect.addFinalizer(() => Effect.sync(() => sessions.delete(session)))
		return session
	})

/** A page view of the session's, which asks the session's handlers to sign in and pick Bluetooth devices. */
const createPageView = (session: Session): View => {
	const { native, handlers, runFork: launch } = sessionOf(session)
	const abort = new AbortController()
	const runFork = <A, E>(effect: Effect.Effect<A, E>) => launch(effect, { signal: abort.signal })
	const view = viewFor(
		new WebContentsView({ webPreferences: { session: native, sandbox: true, contextIsolation: true } }),
	)
	const contents = view.page
	const webContents = nativeView(view).webContents
	webContents.once("destroyed", () => abort.abort())
	// Electron turns off pinching to zoom, which Chrome has; a new document's renderer may start without the
	// limits, so they are set again on every navigation.
	const allowPinch = () => void webContents.setVisualZoomLevelLimits(1, 3).catch(() => undefined)
	allowPinch()
	webContents.on("did-navigate", allowPinch)
	// Electron cancels a request to sign in that nobody answers.
	webContents.on("login", (event, details, authInfo, callback) => {
		event.preventDefault()
		const host = authInfo.isProxy
			? `${authInfo.host}:${authInfo.port}`
			: URL.canParse(details.url)
				? new URL(details.url).host
				: authInfo.host
		runFork(
			handlers.signIn({ page: contents, host, realm: authInfo.realm, proxy: authInfo.isProxy }).pipe(
				Effect.map(
					Option.match({
						onNone: () => callback(),
						onSome: ({ username, password }) => callback(username, password),
					}),
				),
				Effect.tapCause(logFailure("A sign-in request")),
				Effect.catchCause(() => Effect.sync(() => callback())),
			),
		)
	})
	/**
	 * A page's Web Bluetooth request. Chromium reports the devices it finds as it scans, over and over,
	 * and Electron cancels a request nobody handles. So the scan runs a moment, then the devices found are
	 * offered, and the answer goes to the latest callback, the one Chromium waits on.
	 */
	let scanning = false
	let found: ReadonlyArray<Electron.BluetoothDevice> = []
	let respond: (deviceId: string) => void = () => undefined
	webContents.on("select-bluetooth-device", (event, devices, callback) => {
		event.preventDefault()
		found = devices
		respond = callback
		if (scanning) return
		scanning = true
		runFork(
			Effect.sleep(BLUETOOTH_SCAN_MS).pipe(
				Effect.andThen(
					Effect.suspend(() =>
						webContents.isDestroyed()
							? Effect.succeed(Option.none<string>())
							: handlers.chooseDevice({
									kind: "Bluetooth",
									asker: askerOf(webContents.getURL()),
									devices: found.map(({ deviceId, deviceName }) => ({
										id: deviceId,
										label: deviceName,
									})),
								}),
					),
				),
				Effect.tapCause(logFailure("Choosing a Bluetooth device")),
				Effect.catchCause(() => Effect.succeed(Option.none<string>())),
				Effect.map((chosen) => {
					scanning = false
					respond(Option.getOrElse(chosen, () => ""))
				}),
			),
		)
	})
	return view
}

const messages = (channel: string) =>
	Stream.callback<PageMessage>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				// BOUNDARY: what the page sent, decoded by whoever listens on the channel.
				const listener = (event: Electron.IpcMainEvent, payload: unknown) => {
					const fromMainFrame = event.senderFrame === event.sender.mainFrame
					Queue.offerUnsafe(queue, {
						page: pageOf(event.sender),
						fromMainFrame,
						fromUiDocument:
							uiViews.has(event.sender) &&
							fromMainFrame &&
							isUiDocument(event.senderFrame?.url ?? ""),
						payload,
					})
				}
				ipcMain.on(channel, listener)
				return listener
			}),
			(listener) => Effect.sync(() => ipcMain.off(channel, listener)),
		),
	)

const handleCertificates = (handlers: CertificateHandlers) =>
	Effect.gen(function* () {
		const runFork = yield* FiberSet.makeRuntime()
		const untrusted = (
			event: Electron.Event,
			_contents: Electron.WebContents,
			url: string,
			error: string,
			certificate: Electron.Certificate,
			callback: (trusted: boolean) => void,
			mainFrame: boolean,
		) => {
			const asking = handlers.untrusted({ url, error, fingerprint: certificate.fingerprint, mainFrame })
			if (Option.isNone(asking)) return
			event.preventDefault()
			runFork(
				asking.value.pipe(
					Effect.tapCause(logFailure("A certificate question")),
					Effect.catchCause(() => Effect.succeed(false)),
					Effect.map(callback),
				),
			)
		}
		const client = (
			event: Electron.Event,
			_contents: Electron.WebContents | null,
			url: string,
			certificates: Array<Electron.Certificate>,
			callback: (certificate?: Electron.Certificate) => void,
		) => {
			event.preventDefault()
			runFork(
				handlers
					.chooseClient(
						url,
						certificates.map(({ subjectName, issuerName }) => ({
							subject: subjectName,
							issuer: issuerName,
						})),
					)
					.pipe(
						Effect.map((index) =>
							callback(Option.isSome(index) ? certificates[index.value] : undefined),
						),
						Effect.tapCause(logFailure("Choosing a client certificate")),
						Effect.catchCause(() => Effect.sync(() => callback())),
					),
			)
		}
		yield* Effect.acquireRelease(
			Effect.sync(() => {
				app.on("certificate-error", untrusted)
				app.on("select-client-certificate", client)
			}),
			() =>
				Effect.sync(() => {
					app.off("certificate-error", untrusted)
					app.off("select-client-certificate", client)
				}),
		)
	})

/** `page`, made to open no window: an offscreen page or a script's must put nothing on screen. */
const windowless = (page: Page): Page => {
	page.handle({ openWindow: () => "Deny" })
	return page
}

const createOffscreenPage = (session: Session, size: { width: number; height: number }) =>
	Effect.acquireRelease(
		Effect.sync(
			() =>
				new BrowserWindow({
					show: false,
					width: size.width,
					height: size.height,
					webPreferences: {
						session: nativeSession(session),
						offscreen: true,
						sandbox: true,
						contextIsolation: true,
						backgroundThrottling: false,
					},
				}),
		),
		(window) => Effect.sync(() => window.destroy()),
	).pipe(Effect.map((window) => windowless(pageOf(window.webContents))))

/** The in-memory session scripts run in: the page itself is about:blank, and anything it fetches is refused. */
let scriptSession: ElectronSession | undefined
const sessionForScripts = () => {
	if (scriptSession !== undefined) return scriptSession
	const created = electronSession.fromPartition(`bark-code-${crypto.randomUUID()}`, { cache: false })
	created.webRequest.onBeforeRequest((details, callback) =>
		callback({ cancel: !details.url.startsWith("about:") && !details.url.startsWith("devtools:") }),
	)
	created.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
	scriptSession = created
	return created
}

/** How each session tells its extensions about a tab (`Channel.tabActivity`), by the session. */
const tabActivities = new WeakMap<ElectronSession, (tabId: number) => TabActivity>()
const UNKNOWN_TAB: TabActivity = { active: false, windowId: -1 }

/** Answers the extensions' preload, which waits for it: see `extension-preload.ts`. */
const answerTabActivity = (
	event: { returnValue: unknown },
	session: ElectronSession,
	// BOUNDARY: the tab id is whatever the extension's preload sent.
	tabId: unknown,
) => {
	event.returnValue =
		typeof tabId === "number" ? (tabActivities.get(session)?.(tabId) ?? UNKNOWN_TAB) : UNKNOWN_TAB
}

/** One handler for every extension page, answered for the page's own session. */
const answerPagesTabActivity = (event: Electron.IpcMainEvent, tabId: unknown) =>
	answerTabActivity(event, event.sender.session, tabId)

/** What each script page's calls go to, by its page's id; scripts can run side by side. */
// BOUNDARY: what the script passed, answered by the control server.
const scriptCalls = new Map<number, (tag: string, payload: unknown) => Promise<unknown>>()
let answeringScripts = false

/** One handler for every script page: a call is answered for the page that made it, and no other. */
const answerScripts = () => {
	if (answeringScripts) return
	answeringScripts = true
	// BOUNDARY: the tag and payload are whatever the script passed.
	ipcMain.handle(Channel.codeCall, (event, tag: unknown, payload: unknown) => {
		const call = scriptCalls.get(event.sender.id)
		if (call === undefined) throw new Error("Not a script's page")
		return typeof tag === "string"
			? call(tag, payload)
			: Promise.resolve({ ok: false, reason: "Invalid", message: `bark has no ${String(tag)}` })
	})
}

const consoleLevel = (level: string) =>
	level === "debug" || level === "info" || level === "warning" || level === "error" ? level : "info"

const createScriptHost = (
	call: (tag: string, payload: unknown) => Promise<unknown>,
	onConsole: (message: {
		readonly level: "debug" | "info" | "warning" | "error"
		readonly message: string
	}) => void,
) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const window = new BrowserWindow({
				show: false,
				webPreferences: {
					session: sessionForScripts(),
					preload: CODE_PRELOAD,
					sandbox: true,
					contextIsolation: true,
					nodeIntegration: false,
					backgroundThrottling: false,
				},
			})
			answerScripts()
			scriptCalls.set(window.webContents.id, call)
			// Heard at once, before the script's answer, so its last lines are kept.
			window.webContents.on("console-message", ({ level, message }) =>
				onConsole({ level: consoleLevel(level), message }),
			)
			return window
		}),
		(window) =>
			Effect.sync(() => {
				scriptCalls.delete(window.webContents.id)
				window.destroy()
			}),
	).pipe(Effect.map((window): ScriptHost => ({ page: windowless(pageOf(window.webContents)) })))

/**
 * Widevine, which castlabs' Electron (`electron-releases`, the `+wvcus` builds) downloads and updates as a
 * Chromium component, and which DRM video (Prime Video, Netflix, Disney+) needs to play. A page loaded
 * before it is ready finds no key system. The first launch downloads it: past the deadline, or offline,
 * the browser starts without it and it is ready for the pages loaded after.
 */
const WIDEVINE_DEADLINE = "10 seconds"
let cdmReady = false
const widevineReady = Effect.tryPromise(() =>
	components.whenReady().then(() => {
		cdmReady = true
	}),
).pipe(
	Effect.timeout(WIDEVINE_DEADLINE),
	Effect.tap(() => Effect.logInfo("Widevine is ready", components.status())),
	Effect.catchCause((cause) => Effect.logWarning("Widevine is not ready", cause)),
	Effect.withSpan("ElectronEngine.widevineReady"),
)

/**
 * The app's processes that went without being asked to. A renderer is heard of apart from the others
 * (`child-process-gone` leaves renderers out); one that exited cleanly is not news.
 */
const processesGone = Stream.callback<ProcessGone>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const child = (_event: Electron.Event, details: Electron.Details) => {
				if (details.reason !== "clean-exit")
					Queue.offerUnsafe(queue, { process: details.type, reason: details.reason })
			}
			const renderer = (
				_event: Electron.Event,
				_contents: Electron.WebContents,
				details: Electron.RenderProcessGoneDetails,
			) => {
				if (details.reason !== "clean-exit")
					Queue.offerUnsafe(queue, { process: "Renderer", reason: details.reason })
			}
			app.on("child-process-gone", child)
			app.on("render-process-gone", renderer)
			return { child, renderer }
		}),
		({ child, renderer }) =>
			Effect.sync(() => {
				app.off("child-process-gone", child)
				app.off("render-process-gone", renderer)
			}),
	),
)

const Pages = Layer.effect(
	Engine,
	Effect.gen(function* () {
		yield* Effect.promise(() => app.whenReady())
		const fs = yield* FileSystem.FileSystem
		// Touch ID signs in to sites with passkeys kept in the keychain. Only a Bark.app packed with its
		// provisioning profile is signed with the keychain group (`scripts/pack-mac.sh`); elsewhere sites
		// are told there is no Touch ID rather than failing on it.
		if (
			process.platform === "darwin" &&
			app.isPackaged &&
			existsSync(join(process.resourcesPath, "..", "embedded.provisionprofile"))
		) {
			app.configureWebAuthn({ touchID: { keychainAccessGroup: WEBAUTHN_KEYCHAIN_GROUP } })
		}
		yield* widevineReady
		yield* floatPictureInPicture
		yield* Effect.acquireRelease(
			Effect.sync(() => ipcMain.on(Channel.tabActivity, answerPagesTabActivity)),
			() => Effect.sync(() => ipcMain.off(Channel.tabActivity, answerPagesTabActivity)),
		)
		// The UI shows the extensions' buttons; their icons load over `crx://` in the UI's own session.
		ElectronChromeExtensions.handleCRXProtocol(electronSession.defaultSession)
		// Only the trusted bootstrap is served here. User code is sent after the opaque frame loads.
		let widgetDocument: string | undefined
		electronSession.defaultSession.protocol.handle("bark-widget", (request) => {
			if (request.url !== WIDGET_URL) return new Response(null, { status: 404 })
			if (!widgetDocument) {
				const runtime = readFileSync(join(import.meta.dirname, "widget-runtime.js"), "utf8")
				widgetDocument = `<!doctype html><meta charset="utf-8"><body><div id="root"></div><script>${runtime.replace(/<\/script/gi, "<\\/script")}</script>`
			}
			return new Response(widgetDocument, {
				headers: {
					"Content-Type": "text/html; charset=utf-8",
					"Content-Security-Policy":
						"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'; sandbox allow-scripts",
					"Permissions-Policy":
						"camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=(), clipboard-write=(), fullscreen=(), payment=(), usb=()",
				},
			})
		})
		return Engine.of({
			runtimeVersions: { electron: process.versions.electron, chromium: process.versions.chrome },
			version: `Chromium ${process.versions.chrome}`,
			processesGone,
			capabilities: {
				extensions: true,
				isolatedWorlds: true,
				pictureInPicture: true,
				get widevine() {
					return cdmReady ? ("Ready" as const) : ("Pending" as const)
				},
			},
			automation: { createOffscreenPage, createScriptHost },
			createPageView,
			createSession: createSession(fs),
			handleCertificates,
		})
	}),
).pipe(Layer.provide(NodeServices.layer))

const Windows = Layer.succeed(WindowHost, {
	hasFocus: () => BaseWindow.getFocusedWindow() !== null,
	createWindow,
	focusedWindow: () => {
		const focused = BaseWindow.getFocusedWindow()
		return focused === null ? undefined : hostOf(focused)
	},
})
const Ui = Layer.effect(
	UiHost,
	Effect.gen(function* () {
		const context = yield* Effect.context<never>()
		const schemes = new Set<string>()
		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				for (const scheme of schemes) electronSession.defaultSession.protocol.unhandle(scheme)
			}),
		)
		return UiHost.of({
			createUiView: () => {
				const view = viewFor(
					new WebContentsView({
						webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true },
					}),
				)
				// After `viewFor`, whose page answers window.open as its handlers say: a UI view opens none.
				guardUi(nativeView(view).webContents)
				view.setBackgroundColor("#00000000")
				return view
			},
			loadUi: (view, query) => {
				const contents = nativeView(view).webContents
				const loading =
					UI_URL === undefined
						? contents.loadFile(UI_FILE, query === undefined ? {} : { query: { ...query } })
						: contents.loadURL(
								query === undefined
									? UI_URL
									: `${UI_URL}?${new URLSearchParams({ ...query }).toString()}`,
							)
				// A UI that did not load leaves an empty window, which the log explains.
				void loading.catch((cause: unknown) =>
					Effect.runForkWith(context)(Effect.logWarning("The UI did not load", cause)),
				)
			},
			serveUi: (scheme, handler) => {
				electronSession.defaultSession.protocol.handle(scheme, (request) =>
					Effect.runPromiseWith(context)(handler(request)),
				)
				schemes.add(scheme)
			},
			messages,
		})
	}),
)
export const ElectronEngine = Layer.mergeAll(Pages, Windows, Ui)
