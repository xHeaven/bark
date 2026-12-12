/**
 * The downloads, after Arc's bucket at the sidebar's foot. Hovering the bucket peeks at the latest few, a
 * card over the sidebar with a picture of each file, that goes again once the pointer has left both. A
 * click on the bucket, or Show All, grows the card into the big view: every download as a large tile.
 * Click a file to open it, drag it out to the Finder or another app, or right-click it for the rest. One
 * that was cancelled or cut off has Retry, which downloads it again.
 *
 * It is drawn in the overlay's view, over the page, while `BrowserState.overlay` is `Downloads`. The
 * overlay's view covers the bucket too, so while the card is up the bucket is drawn here as well
 * (`.dl-bucket`), where it takes the hover and the click. Closed, the card sinks back into the bucket as
 * the other overlays do, then tells the shell (`FinishedOverlayExit`).
 */
import {
	BrowserState,
	canRetry,
	type Download,
	DownloadId,
	downloadProgress,
	isActive,
	type Rect,
	ShellCommand,
	thumbnailUrl,
} from "@bark/protocol"
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Clock, Effect, Layer, Schema, Stream } from "effect"
import { detailOf, kindOf } from "./download-text.ts"
import { type Glyph, Icon } from "./Icon.ts"
import { isMac } from "./keys.ts"
import { closeOverlay, DOWNLOADS_EXIT_MS, finishExit, WaitForExit, waitForExit } from "./overlay-exit.ts"
import { send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { shownTheme, themeStyle } from "./theme.ts"

/** How many the peek shows; the big view shows them all. */
const PEEK_COUNT = 5
/** The peek's rows and its footer, in CSS pixels, so its height is known and can grow into the big view. */
const PEEK_ROW = 56
const PEEK_PADDING = 8
const PEEK_FOOTER = 40
/** The pictures, in device pixels: twice their size in the card, for the Retina display. */
const PEEK_THUMBNAIL = 96
const TILE_THUMBNAIL = 440

const DownloadsMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState, now: Schema.Finite },
	EnteredCard: {},
	LeftCard: {},
	CompletedWaitToClose: {},
	PressedOutside: {},
	PressedEscape: {},
	CompletedWaitForExit: {},
	ClickedBucket: {},
	ClickedShowAll: {},
	ClickedOpenFolder: {},
	ClickedClose: {},
	ClickedDownload: { id: DownloadId },
	ClickedReveal: { id: DownloadId },
	ClickedCancel: { id: DownloadId },
	ClickedRetry: { id: DownloadId },
	DraggedDownload: { id: DownloadId },
	RightClickedDownload: { id: DownloadId },
})
type DownloadsMessage = typeof DownloadsMessage.Type

const DownloadsModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	/** What the card showed when it closed, which it keeps showing while it animates away. */
	leaving: Schema.NullOr(BrowserState),
	/** Whether the pointer is over the card or the bucket, which keeps a peek open. */
	hovered: Schema.Boolean,
	/** The time of the last state, which the card's "3 days ago" counts from. */
	now: Schema.Finite,
})
type DownloadsModel = typeof DownloadsModel.Type

const DownloadsDef = Html.component({ name: "Downloads", model: DownloadsModel, message: DownloadsMessage })

type H = Component.Helper<typeof DownloadsDef>

/**
 * How long a peek stays once the pointer has left: long enough to cross from the bucket to the card, or
 * to come back after overshooting it.
 */
class WaitToClose extends Command.Service<WaitToClose>()("downloads/WaitToClose", {
	args: {},
	success: DownloadsMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.sleep("220 millis").pipe(Effect.as(DownloadsMessage.CompletedWaitToClose())),
		),
	)
}

/** The downloads overlay while it is open, which is all that says it is. */
const openOf = (browser: BrowserState | null) =>
	browser?.overlay?._tag === "Downloads" ? browser.overlay : null

const peekHeight = (count: number) => PEEK_PADDING * 2 + Math.max(1, count) * PEEK_ROW + PEEK_FOOTER

/** The file's picture over a tile with its kind, which shows until the picture has loaded, or instead. */
const Thumbnail = (h: H, download: Download, size: number) => {
	const progress = downloadProgress(download)
	return h.span
		.class("dl-thumb", download.state !== "Completed" && "pending")
		.attr("aria-hidden", "true")
		.children(
			h.span.class("dl-kind").children(kindOf(download.name)),
			download.state === "Completed" &&
				h.img.attrs({ src: thumbnailUrl(download.id, size), alt: "", draggable: "false" }),
			isActive(download) &&
				h.span
					.class("dl-ring", progress === null && "indeterminate")
					.style({ "--progress": `${(progress ?? 0.25) * 360}deg` }),
		)
}

const RoundButton = (h: H, glyph: Glyph, label: string, message: DownloadsMessage) =>
	h.button
		.class("dl-round")
		.attrs({ "aria-label": label, title: label })
		.on("click", message)
		.children(Icon(h, glyph))

/** What every download is, in either view: open it, drag it out, or right-click it. */
const DownloadItem = (h: H, download: Download, now: number, kind: "row" | "tile", mac: boolean) => {
	const active = isActive(download)
	const failed = download.state === "Cancelled" || download.state === "Interrupted"
	const progress = downloadProgress(download)
	return h.li
		.class(`dl-${kind}`, active && "active", failed && "failed")
		.attrs({ draggable: "true" })
		.on("dragstart", DownloadsMessage.DraggedDownload({ id: download.id }), { preventDefault: true })
		.on("contextmenu", DownloadsMessage.RightClickedDownload({ id: download.id }), {
			preventDefault: true,
		})
		.children(
			h.button
				.class("dl-open")
				.attrs({ title: download.name })
				.on("click", DownloadsMessage.ClickedDownload({ id: download.id }))
				.children(
					Thumbnail(h, download, kind === "row" ? PEEK_THUMBNAIL : TILE_THUMBNAIL),
					h.span
						.class("dl-text")
						.children(
							h.span.class("dl-name").children(download.name),
							h.span.class("dl-detail").children(detailOf(download, now)),
							active &&
								h.span
									.class("dl-bar", progress === null && "indeterminate")
									.children(h.span.style({ width: `${(progress ?? 0.3) * 100}%` })),
						),
				),
			active
				? RoundButton(
						h,
						"close",
						"Cancel Download",
						DownloadsMessage.ClickedCancel({ id: download.id }),
					)
				: canRetry(download)
					? RoundButton(h, "reload", "Retry", DownloadsMessage.ClickedRetry({ id: download.id }))
					: RoundButton(
							h,
							"search",
							mac ? "Show in Finder" : "Show in Folder",
							DownloadsMessage.ClickedReveal({ id: download.id }),
						),
		)
}

const Empty = (h: H) =>
	h.div.class("dl-empty").children(Icon(h, "downloads"), h.span.children("Nothing downloaded yet"))

const Peek = (h: H, browser: BrowserState, now: number) => {
	const shown = browser.downloads.slice(0, PEEK_COUNT)
	const mac = isMac(browser)
	return [
		shown.length === 0
			? Empty(h)
			: h.ul.class("dl-list").children(shown.map((each) => DownloadItem(h, each, now, "row", mac))),
		h.footer.class("dl-peek-footer").children(
			h.button
				.class("dl-show-all")
				.on("click", DownloadsMessage.ClickedShowAll())
				.children(
					browser.downloads.length > PEEK_COUNT
						? `Show All ${browser.downloads.length}`
						: "Show All",
					Icon(h, "expand"),
				),
		),
	]
}

const Big = (h: H, browser: BrowserState, now: number) => {
	const mac = isMac(browser)
	return [
		h.header
			.class("dl-header")
			.children(
				h.h2.children("Downloads"),
				h.span.class("dl-count").children(String(browser.downloads.length)),
				h.div.class("spacer"),
				h.button
					.class("dl-folder")
					.on("click", DownloadsMessage.ClickedOpenFolder())
					.children(Icon(h, "folder"), "Open Folder"),
				RoundButton(h, "close", "Close", DownloadsMessage.ClickedClose()),
			),
		browser.downloads.length === 0
			? Empty(h)
			: h.ul
					.class("dl-grid")
					.children(browser.downloads.map((each) => DownloadItem(h, each, now, "tile", mac))),
	]
}

/** The bucket's stand-in over the sidebar's own, which the overlay's view covers while the card is up. */
const Bucket = (h: H, anchor: Rect) =>
	h.button
		.class("dl-bucket")
		.attrs({ "aria-label": "Downloads", title: "Downloads" })
		.style({
			left: `${anchor.x}px`,
			top: `${anchor.y}px`,
			width: `${anchor.width}px`,
			height: `${anchor.height}px`,
		})
		.on("mouseenter", DownloadsMessage.EnteredCard())
		.on("mouseleave", DownloadsMessage.LeftCard())
		.on("click", DownloadsMessage.ClickedBucket())
		.children(Icon(h, "downloads"))

const DownloadsNoDeps = DownloadsDef.make({
	init: () => ({ browser: null, leaving: null, hovered: true, now: 0 }),
	update: {
		ChangedBrowserState: ($, { state, now }) => {
			const wasOpen = openOf($.model.browser) !== null
			// Open, or opened again mid-exit, which turns the exit around from wherever it got to. A peek
			// opens because the pointer is on the bucket.
			if (openOf(state) !== null) {
				return $.evolve({
					browser: state,
					leaving: null,
					now,
					hovered: wasOpen ? $.model.hovered : true,
				})
			}
			return wasOpen
				? $.evolve({ browser: state, leaving: $.model.browser, now }).run(
						waitForExit(DOWNLOADS_EXIT_MS, DownloadsMessage.CompletedWaitForExit()),
					)
				: $.evolve({ browser: state, now })
		},
		EnteredCard: ($) => $.evolve({ hovered: true }),
		LeftCard: ($) => $.evolve({ hovered: false }).run(WaitToClose.make({})),
		CompletedWaitToClose: ($) =>
			openOf($.model.browser)?.expanded === false && !$.model.hovered ? $.run(closeOverlay) : $.model,
		PressedOutside: ($) => {
			if (openOf($.model.browser) !== null) return $.run(closeOverlay)
			// A press while it animates away is meant for the page: the exit ends now, so the next one lands.
			return $.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit)
		},
		PressedEscape: ($) => $.run(closeOverlay),
		CompletedWaitForExit: ($) =>
			$.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit),
		ClickedBucket: ($) =>
			$.run(
				send(
					ShellCommand.cases.OpenDownloads.make({
						anchor: openOf($.model.browser)?.anchor ?? null,
						expanded: true,
					}),
				),
			),
		ClickedShowAll: ($) =>
			$.run(
				send(
					ShellCommand.cases.OpenDownloads.make({
						anchor: openOf($.model.browser)?.anchor ?? null,
						expanded: true,
					}),
				),
			),
		ClickedOpenFolder: ($) => $.run(send(ShellCommand.cases.OpenDownloadsFolder.make({}))),
		ClickedClose: ($) => $.run(closeOverlay),
		ClickedDownload: ($, { id }) => {
			const download = $.model.browser?.downloads.find((each) => each.id === id)
			return download?.state === "Completed"
				? $.run(send(ShellCommand.cases.OpenDownload.make({ id })))
				: $.run(send(ShellCommand.cases.RevealDownload.make({ id })))
		},
		ClickedReveal: ($, { id }) =>
			$.run(send(ShellCommand.cases.RevealDownload.make({ id }))).run(closeOverlay),
		ClickedCancel: ($, { id }) => $.run(send(ShellCommand.cases.CancelDownload.make({ id }))),
		ClickedRetry: ($, { id }) => $.run(send(ShellCommand.cases.RetryDownload.make({ id }))),
		DraggedDownload: ($, { id }) => $.run(send(ShellCommand.cases.DragDownload.make({ id }))),
		RightClickedDownload: ($, { id }) => $.run(send(ShellCommand.cases.ShowDownloadMenu.make({ id }))),
	},
	subscriptions: ({ model }) => [
		Subscription.make(
			"browserState",
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.states)).pipe(
				// The time comes from Effect's clock, so a test can say when "3 days ago" is counted from.
				Stream.mapEffect((state) =>
					Effect.map(Clock.currentTimeMillis, (now) =>
						DownloadsMessage.ChangedBrowserState({ state, now }),
					),
				),
			),
		),
		openOf(model.browser) !== null &&
			HtmlSubscription.onDocument("keydown", ({ key }) =>
				key === "Escape" ? DownloadsMessage.PressedEscape() : undefined,
			),
	],
	view: (h, model) => {
		const leaving = openOf(model.browser) === null
		const browser = leaving ? model.leaving : model.browser
		const open = openOf(browser)
		if (browser === null || open === null) return h.div.class("dl-layer")
		const peek = !open.expanded
		const shown = Math.min(PEEK_COUNT, browser.downloads.length)
		return h.div
			.class(
				"dl-layer",
				browser.sidebarSide === "Right" && "sidebar-right",
				open.expanded && "expanded",
				leaving && "leaving",
			)
			.style({
				...themeStyle(shownTheme(browser).backdrop),
				// The peek is as wide as the sidebar it lies over.
				"--sidebar-width": `${browser.sidebarWidth}px`,
			})
			.children(
				h.div
					.class("dl-outside")
					.on("pointerdown", DownloadsMessage.PressedOutside())
					.on("mouseenter", DownloadsMessage.LeftCard()),
				open.anchor !== null && Bucket(h, open.anchor),
				h.div
					.class("dl-card", peek ? "peek" : "big")
					.attrs({ role: "dialog", "aria-label": "Downloads" })
					.style(peek ? { height: `${peekHeight(shown)}px` } : {})
					.on("mouseenter", DownloadsMessage.EnteredCard())
					.on("mouseleave", DownloadsMessage.LeftCard())
					.children(peek ? Peek(h, browser, model.now) : Big(h, browser, model.now)),
			)
	},
})

export const Downloads = DownloadsNoDeps.pipe(
	Component.provide(
		Layer.mergeAll(WaitToClose.layer, WaitForExit.layer, SendShellCommand.layer).pipe(
			Layer.provideMerge(ShellBridge.layer),
		),
	),
)
