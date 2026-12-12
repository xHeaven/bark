/**
 * The theme editor, after Arc's: the page goes blank in the theme's colours while it is open, and a
 * popover sits over it by the sidebar, so the window behind changes as the theme does. A colour wheel in
 * the theme's light or dark tones with a handle for each of its colours (drag one to change its hue and
 * saturation; the first takes the others along, so they keep going together), `+` and `−` to add or drop
 * a colour, a shuffle for colours that go together, and Auto, Light and Dark along its top; a row of every theme to switch to, a page at a
 * time, ending with importing Arc's; a wave to slide for intensity and a dial to turn for grain, which tap
 * the trackpad at each step they pass, as Arc's do. It is
 * drawn in the overlay's view, over the page, while `BrowserState.overlay` is `ThemeEditor`; a press
 * outside it or Escape closes it.
 *
 * Closed, it fades back towards the sidebar's foot before it goes, as the site controls do: it keeps
 * drawing what it last showed, with `leaving` on its layer, then tells the shell (`FinishedOverlayExit`).
 */
import {
	type Backdrop,
	BrowserState,
	CONTENT_INSET,
	pageTopOf,
	type HapticPattern,
	MAX_THEME_COLORS,
	modeOf,
	ShellCommand,
	type Theme,
	ThemeId,
	ThemeMode,
	backdropOf,
	pickableThemes,
} from "@bark/protocol"
import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Layer, Queue, Random, Schema, Stream } from "effect"
import { type Glyph, Icon } from "./Icon.ts"
import { closeOverlay, finishExit, THEME_EDITOR_EXIT_MS, WaitForExit, waitForExit } from "./overlay-exit.ts"
import { runAction, send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import {
	backdropFill,
	blendedColors,
	grainOpacity,
	nearestHandle,
	hapticOf,
	movedColors,
	nextColor,
	shuffledColors,
	padPointOf,
	shownTheme,
	themeStyle,
	waveMask,
} from "./theme.ts"

const ThemeEditorMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	PressedOutside: {},
	PressedEscape: {},
	CompletedWaitForExit: {},
	PressedPad: { x: Schema.Finite, y: Schema.Finite },
	DraggedPad: { x: Schema.Finite, y: Schema.Finite },
	ReleasedPad: {},
	ClickedAddColor: {},
	ClickedShuffle: {},
	Rolled: { hue: Schema.Finite, spread: Schema.Finite, saturation: Schema.Finite },
	ClickedRemoveColor: {},
	ClickedMode: { mode: ThemeMode },
	ChangedIntensity: { value: Schema.Finite },
	ChangedGrain: { value: Schema.Finite },
	ClickedTheme: { id: ThemeId },
	ClickedPreviousThemes: {},
	ClickedNextThemes: {},
	ClickedDeleteTheme: { id: ThemeId },
	ClickedImportArcThemes: {},
})
type ThemeEditorMessage = typeof ThemeEditorMessage.Type

const ThemeEditorModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	/** What the editor showed when it closed, which it keeps showing while it animates away. */
	leaving: Schema.NullOr(BrowserState),
	/** The colour whose handle is being dragged on the pad. */
	dragging: Schema.NullOr(Schema.Int),
	/** Which page of the themes' row shows. */
	page: Schema.Int,
	/**
	 * The intensity and grain last asked for, which a drag's next step is measured from: the theme the
	 * shell sends back trails a fast drag, so measuring from it would tap twice or not at all.
	 */
	intensity: Schema.NullOr(Schema.Finite),
	grain: Schema.NullOr(Schema.Finite),
})
type ThemeEditorModel = typeof ThemeEditorModel.Type

const ThemeEditorDef = Html.component({
	name: "ThemeEditor",
	model: ThemeEditorModel,
	message: ThemeEditorMessage,
})

type H = Component.Helper<typeof ThemeEditorDef>

/**
 * Follows a press and drag on the colour pad, in fractions of its box. The pad captures the pointer, so
 * a drag that leaves it keeps reporting, clamped to its edge.
 */
const TrackPad = Mount.makeStream("TrackPad", { args: {} }, (node: HTMLDivElement) =>
	Stream.callback<ThemeEditorMessage>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				let pressed = false
				const at = (event: PointerEvent) => {
					const box = node.getBoundingClientRect()
					const clamp = (value: number) => Math.min(1, Math.max(0, value))
					return {
						x: clamp((event.clientX - box.left) / box.width),
						y: clamp((event.clientY - box.top) / box.height),
					}
				}
				const down = (event: PointerEvent) => {
					if (event.button !== 0 || event.target !== node) return
					node.setPointerCapture(event.pointerId)
					pressed = true
					Queue.offerUnsafe(queue, ThemeEditorMessage.PressedPad(at(event)))
				}
				const move = (event: PointerEvent) => {
					if (pressed) Queue.offerUnsafe(queue, ThemeEditorMessage.DraggedPad(at(event)))
				}
				const up = () => {
					if (!pressed) return
					pressed = false
					Queue.offerUnsafe(queue, ThemeEditorMessage.ReleasedPad())
				}
				node.addEventListener("pointerdown", down)
				node.addEventListener("pointermove", move)
				node.addEventListener("pointerup", up)
				node.addEventListener("lostpointercapture", up)
				return () => {
					node.removeEventListener("pointerdown", down)
					node.removeEventListener("pointermove", move)
					node.removeEventListener("pointerup", up)
					node.removeEventListener("lostpointercapture", up)
				}
			}),
			(remove) => Effect.sync(remove),
		),
	),
)

/** How far one arrow key turns the grain dial. */
const DIAL_STEP = 0.05

/** The dial's sweep, from its bottom left round to its bottom right, in degrees. */
const DIAL_SWEEP = 270

/** How far the wheel scrolls, in pixels, to turn the dial all the way round. */
const DIAL_WHEEL_RANGE = 600

/** A press this close to the dial's centre has no direction yet, so it turns nothing until it leaves. */
const DIAL_DEAD_ZONE = 6

/** A pause in scrolling or keys this long ends the turn: the next starts from the dial's value again. */
const DIAL_IDLE_MS = 400

/**
 * Turns the grain dial as a knob turns: a drag goes round its centre and turns it by as much as it
 * goes round, wherever on it the drag started; the wheel and the arrow keys turn it too. A turn keeps
 * its own value from the dial's `data-value` at its start, as the theme the shell sends back trails it.
 */
const TurnDial = Mount.makeStream("TurnDial", { args: {} }, (node: HTMLDivElement) =>
	Stream.callback<ThemeEditorMessage>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				let value = 0
				let lastInput = 0
				let angle: number | null = null
				let dragging = false
				/** Starts a turn from the dial's value, unless one is still going. */
				const begin = () => {
					const now = performance.now()
					if (!dragging && now - lastInput > DIAL_IDLE_MS)
						value = Number(node.dataset["value"] ?? "0")
					lastInput = now
				}
				const turn = (by: number) => {
					const next = clampFraction(value + by)
					if (next === value) return
					value = next
					Queue.offerUnsafe(queue, ThemeEditorMessage.ChangedGrain({ value }))
				}
				/** The pointer's angle round the centre, in degrees; `null` too near the centre to tell. */
				const angleOf = (event: PointerEvent) => {
					const box = node.getBoundingClientRect()
					const dx = event.clientX - (box.left + box.width / 2)
					const dy = event.clientY - (box.top + box.height / 2)
					return Math.hypot(dx, dy) < DIAL_DEAD_ZONE ? null : (Math.atan2(dy, dx) * 180) / Math.PI
				}
				const down = (event: PointerEvent) => {
					if (event.button !== 0) return
					event.preventDefault()
					node.setPointerCapture(event.pointerId)
					node.focus()
					begin()
					dragging = true
					angle = angleOf(event)
				}
				const move = (event: PointerEvent) => {
					if (!dragging) return
					const next = angleOf(event)
					if (next === null) return
					if (angle !== null) {
						// The shorter way round, so crossing the left, where the angle wraps, turns on smoothly.
						const delta = ((next - angle + 540) % 360) - 180
						turn(delta / DIAL_SWEEP)
					}
					angle = next
				}
				const up = () => {
					dragging = false
					angle = null
					lastInput = 0
				}
				const key = (event: KeyboardEvent) => {
					const step =
						event.key === "ArrowUp" || event.key === "ArrowRight"
							? DIAL_STEP
							: event.key === "ArrowDown" || event.key === "ArrowLeft"
								? -DIAL_STEP
								: 0
					if (step === 0) return
					event.preventDefault()
					begin()
					turn(step)
				}
				const wheel = (event: WheelEvent) => {
					event.preventDefault()
					begin()
					// A mouse's notches come in lines; a trackpad's in pixels.
					const pixels =
						event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY
					turn(-pixels / DIAL_WHEEL_RANGE)
				}
				node.addEventListener("pointerdown", down)
				node.addEventListener("pointermove", move)
				node.addEventListener("pointerup", up)
				node.addEventListener("lostpointercapture", up)
				node.addEventListener("keydown", key)
				node.addEventListener("wheel", wheel, { passive: false })
				return () => {
					node.removeEventListener("pointerdown", down)
					node.removeEventListener("pointermove", move)
					node.removeEventListener("pointerup", up)
					node.removeEventListener("lostpointercapture", up)
					node.removeEventListener("keydown", key)
					node.removeEventListener("wheel", wheel)
				}
			}),
			(remove) => Effect.sync(remove),
		),
	),
)

/** Rolls the dice for the shuffle (`shuffledColors`). */
class RollDice extends Command.Service<RollDice>()("theme/RollDice", {
	args: {},
	success: ThemeEditorMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.all([Random.next, Random.next, Random.next]).pipe(
				Effect.map(([hue, spread, saturation]) =>
					ThemeEditorMessage.Rolled({ hue, spread, saturation }),
				),
			),
		),
	)
}

const isOpen = (browser: BrowserState | null) => browser?.overlay?._tag === "ThemeEditor"

const clampFraction = (value: number) => Math.min(1, Math.max(0, value))

/**
 * Asks the shell for the backdrop the window shows, changed by `change`. Nothing changes here: the edited
 * theme comes back with the next `BrowserState`.
 */
const editBackdrop = (model: ThemeEditorModel, change: (backdrop: Backdrop) => Backdrop) => {
	const changed = change(shownTheme(model.browser).backdrop)
	const backdrop = {
		...changed,
		intensity: clampFraction(changed.intensity),
		grain: clampFraction(changed.grain),
	}
	return send(ShellCommand.cases.EditTheme.make({ backdrop }))
}

/** Moves the handle of colour `index` to the point; the first one's move takes the others along. */
const moveHandle = (model: ThemeEditorModel, index: number, point: { x: number; y: number }) =>
	editBackdrop(model, (backdrop) => ({
		...backdrop,
		colors: movedColors(backdrop.colors, index, point, backdrop.scheme),
	}))

const playHaptic = (pattern: HapticPattern) => send(ShellCommand.cases.PlayHaptic.make({ pattern }))

const MODES: ReadonlyArray<{ readonly mode: ThemeMode; readonly glyph: Glyph; readonly label: string }> = [
	{ mode: "Auto", glyph: "sparkle", label: "Auto: follow the system" },
	{ mode: "Light", glyph: "sun", label: "Light" },
	{ mode: "Dark", glyph: "moon", label: "Dark" },
]

/** How many places the themes' row has a page: the last place of all is the import. */
const PAGE_SIZE = 8

const pageCount = (browser: BrowserState) =>
	Math.ceil((pickableThemes(browser.themes).length + 1) / PAGE_SIZE)

const clampPage = (browser: BrowserState, page: number) => Math.min(pageCount(browser) - 1, Math.max(0, page))

/** The page of the row the selected theme is on, which the editor opens at. */
const pageOfSelected = (browser: BrowserState) =>
	Math.max(
		0,
		Math.floor(
			pickableThemes(browser.themes).findIndex((each) => each.id === browser.themeId) / PAGE_SIZE,
		),
	)

const Modes = (h: H, mode: ThemeMode) =>
	h.div
		.class("te-modes")
		.attr("role", "group")
		.children(
			MODES.map((each) =>
				h.button
					.class("te-mode", mode === each.mode && "selected")
					.attrs({
						"aria-label": each.label,
						title: each.label,
						"aria-pressed": String(mode === each.mode),
					})
					.on("click", ThemeEditorMessage.ClickedMode({ mode: each.mode }))
					.children(Icon(h, each.glyph)),
			),
		)

const ColorPad = (h: H, backdrop: Backdrop, mode: ThemeMode, dragging: number | null) =>
	h.div
		.class("te-pad", backdrop.scheme === "Dark" && "dark", dragging !== null && "dragging")
		.attrs({ role: "group", "aria-label": "Colors" })
		.onMount(TrackPad())
		.children(
			Modes(h, mode),
			backdrop.colors.map((color, index) => {
				const { x, y } = padPointOf(color)
				return h.span
					.class("te-handle", index === 0 && "primary", index === dragging && "active")
					.attrs({ "aria-hidden": "true", title: color })
					.style({ left: `${x * 100}%`, top: `${y * 100}%`, backgroundColor: color })
			}),
			h.div.class("te-pad-buttons").children(
				h.button
					.class("te-pad-button")
					.attrs({ "aria-label": "Remove a color", title: "Remove a color" })
					.disabled(backdrop.colors.length <= 1)
					.on("click", ThemeEditorMessage.ClickedRemoveColor())
					.children(Icon(h, "minus")),
				h.button
					.class("te-pad-button")
					.attrs({ "aria-label": "Add a color", title: "Add a color" })
					.disabled(backdrop.colors.length >= MAX_THEME_COLORS)
					.on("click", ThemeEditorMessage.ClickedAddColor())
					.children(Icon(h, "plus")),
				h.button
					.class("te-pad-button")
					.attrs({ "aria-label": "Shuffle colors", title: "Shuffle colors" })
					.on("click", ThemeEditorMessage.ClickedShuffle())
					.children(Icon(h, "shuffle")),
			),
		)

/**
 * The intensity, as Arc's: how much of its colours the theme shows, from the plain neutral of its scheme
 * at none to the colours as picked at full. A handle slides along a faint track, trailing a wave that
 * calms as it slides down, flat at none.
 */
const Wave = (h: H, value: number) =>
	h.label
		.class("te-wave")
		.attr("title", "Intensity")
		.style({ "--value": value.toFixed(3), "--wave": waveMask(value) })
		.children(
			h.span.class("te-wave-track").attr("aria-hidden", "true"),
			h.span.class("te-wave-line").attr("aria-hidden", "true"),
			h.input
				.attrs({ type: "range", min: "0", max: "100", step: "1", "aria-label": "Intensity" })
				.value(String(Math.round(value * 100)))
				.on("input", ({ value }) =>
					ThemeEditorMessage.ChangedIntensity({ value: Number(value) / 100 }),
				),
		)

/** The grain: a knob to turn, its ring of ticks lit up to where it points. */
const Dial = (h: H, value: number) => {
	const percent = String(Math.round(value * 100))
	return h.div
		.class("te-dial")
		.attrs({
			role: "slider",
			tabindex: "0",
			title: "Grain",
			"aria-label": "Grain",
			"aria-valuemin": "0",
			"aria-valuemax": "100",
			"aria-valuenow": percent,
			"data-value": value.toFixed(3),
		})
		.style({ "--value": value.toFixed(3), "--knob-grain": grainOpacity(Math.max(value, 0.4)).toFixed(3) })
		.onMount(TurnDial())
		.children(
			h.span.class("te-dial-ticks").attr("aria-hidden", "true"),
			h.span.class("te-dial-knob").attr("aria-hidden", "true"),
			h.span.class("te-dial-pointer").attr("aria-hidden", "true"),
		)
}

const Swatch = (h: H, theme: Theme, browser: BrowserState) => {
	const backdrop = backdropOf(theme, browser.appearance)
	const selected = theme.id === browser.themeId
	return h.li.class("te-theme", selected && "selected").children(
		h.button
			.class("te-swatch")
			.attrs({ title: theme.name, "aria-label": theme.name, "aria-pressed": String(selected) })
			.style({
				backgroundImage: backdropFill(backdrop),
				"--swatch-grain": grainOpacity(backdrop.grain).toFixed(3),
			})
			.on("click", ThemeEditorMessage.ClickedTheme({ id: theme.id })),
		theme.origin !== "Preset" &&
			h.button
				.class("te-theme-delete")
				.attrs({ "aria-label": `Delete ${theme.name}`, title: `Delete ${theme.name}` })
				.on("click", ThemeEditorMessage.ClickedDeleteTheme({ id: theme.id }))
				.children(Icon(h, "close")),
	)
}

/** The themes, a page at a time between chevrons, with importing Arc's last. */
const Themes = (h: H, browser: BrowserState, page: number) => {
	const shown = clampPage(browser, page)
	const places = [...pickableThemes(browser.themes).map((each) => Swatch(h, each, browser)), ImportPlace(h)]
	return h.div.class("te-row").children(
		h.button
			.class("te-page")
			.attrs({ "aria-label": "Previous themes", title: "Previous themes" })
			.disabled(shown === 0)
			.on("click", ThemeEditorMessage.ClickedPreviousThemes())
			.children(Icon(h, "chevron-left")),
		h.ul
			.class("te-themes")
			.attr("aria-label", "Themes")
			.children(places.slice(shown * PAGE_SIZE, (shown + 1) * PAGE_SIZE)),
		h.button
			.class("te-page")
			.attrs({ "aria-label": "More themes", title: "More themes" })
			.disabled(shown >= pageCount(browser) - 1)
			.on("click", ThemeEditorMessage.ClickedNextThemes())
			.children(Icon(h, "chevron-right")),
	)
}

const ImportPlace = (h: H) =>
	h.li
		.class("te-theme")
		.children(
			h.button
				.class("te-swatch", "te-import")
				.attrs({ title: "Import the themes of your Arc spaces", "aria-label": "Import from Arc" })
				.on("click", ThemeEditorMessage.ClickedImportArcThemes())
				.children(Icon(h, "import")),
		)

const Popover = (h: H, model: ThemeEditorModel, browser: BrowserState) => {
	const { theme, backdrop } = shownTheme(browser)
	return h.div
		.class("te-popover", backdrop.scheme === "Dark" && "dark")
		.attrs({ role: "dialog", "aria-label": `Edit Theme: ${theme.name}` })
		.children(
			ColorPad(h, backdrop, modeOf(theme), model.dragging),
			Themes(h, browser, model.page),
			h.div.class("te-dials").children(Wave(h, backdrop.intensity), Dial(h, backdrop.grain)),
		)
}

/**
 * The page, blank while the theme is edited, as Arc's is: the theme's colour with its colours glowing
 * through, so the theme shows on a page as well as round it.
 */
const BlankPage = (h: H, backdrop: Backdrop) =>
	h.div
		.class("te-page-blank")
		.attr("aria-hidden", "true")
		.children(
			blendedColors(backdrop).map((color, index) =>
				h.span.class("te-glow", `at-${index}`).style({ backgroundColor: color }),
			),
		)

const ThemeEditorNoDeps = ThemeEditorDef.make({
	init: () => ({ browser: null, leaving: null, dragging: null, page: 0, intensity: null, grain: null }),
	update: {
		ChangedBrowserState: ($, { state }) => {
			// Open, or opened again mid-exit, which turns the exit around from wherever it got to.
			if (isOpen(state))
				return isOpen($.model.browser)
					? $.evolve({ browser: state, leaving: null, page: clampPage(state, $.model.page) })
					: // Opened, it shows the page with the selected theme, and the dials start from the theme's.
						$.evolve({
							browser: state,
							leaving: null,
							page: pageOfSelected(state),
							intensity: null,
							grain: null,
						})
			return isOpen($.model.browser)
				? $.evolve({ browser: state, leaving: $.model.browser, dragging: null }).run(
						waitForExit(THEME_EDITOR_EXIT_MS, ThemeEditorMessage.CompletedWaitForExit()),
					)
				: $.evolve({ browser: state })
		},
		PressedOutside: ($) => {
			if (isOpen($.model.browser)) return $.run(closeOverlay)
			// A press while it animates away is meant for the page: the exit ends now, so the next one lands.
			return $.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit)
		},
		CompletedWaitForExit: ($) =>
			$.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit),
		PressedEscape: ($) => $.run(closeOverlay),
		PressedPad: ($, point) => {
			const colors = shownTheme($.model.browser).backdrop.colors
			const index = nearestHandle(colors, point)
			return $.evolve({ dragging: index }).run(moveHandle($.model, index, point))
		},
		DraggedPad: ($, point) =>
			$.model.dragging === null ? $.model : $.run(moveHandle($.model, $.model.dragging, point)),
		ReleasedPad: ($) => $.evolve({ dragging: null }),
		ClickedAddColor: ($) =>
			$.run(
				editBackdrop($.model, (backdrop) => {
					const last = backdrop.colors.at(-1)
					return last === undefined || backdrop.colors.length >= MAX_THEME_COLORS
						? backdrop
						: { ...backdrop, colors: [...backdrop.colors, nextColor(last)] }
				}),
			),
		ClickedShuffle: ($) => $.run(RollDice.make({})),
		Rolled: ($, roll) =>
			$.run(
				editBackdrop($.model, (backdrop) => ({
					...backdrop,
					// A single colour has nothing to go with, so a shuffle makes at least two.
					colors: shuffledColors(Math.max(2, backdrop.colors.length), backdrop.scheme, roll),
				})),
			),
		ClickedRemoveColor: ($) =>
			$.run(
				editBackdrop($.model, (backdrop) =>
					backdrop.colors.length <= 1
						? backdrop
						: { ...backdrop, colors: backdrop.colors.slice(0, -1) },
				),
			),
		ClickedMode: ($, { mode }) => $.run(send(ShellCommand.cases.SetThemeMode.make({ mode }))),
		ChangedIntensity: ($, { value }) => {
			const from = $.model.intensity ?? shownTheme($.model.browser).backdrop.intensity
			const edited = $.evolve({ intensity: value }).run(
				editBackdrop($.model, (backdrop) => ({ ...backdrop, intensity: value })),
			)
			const haptic = hapticOf(from, value)
			return haptic === null ? edited : edited.run(playHaptic(haptic))
		},
		ChangedGrain: ($, { value }) => {
			const from = $.model.grain ?? shownTheme($.model.browser).backdrop.grain
			const edited = $.evolve({ grain: value }).run(
				editBackdrop($.model, (backdrop) => ({ ...backdrop, grain: value })),
			)
			const haptic = hapticOf(from, value)
			return haptic === null ? edited : edited.run(playHaptic(haptic))
		},
		ClickedPreviousThemes: ($) =>
			$.model.browser === null
				? $.model
				: $.evolve({ page: clampPage($.model.browser, $.model.page - 1) }),
		ClickedNextThemes: ($) =>
			$.model.browser === null
				? $.model
				: $.evolve({ page: clampPage($.model.browser, $.model.page + 1) }),
		ClickedTheme: ($, { id }) => $.run(send(ShellCommand.cases.SelectTheme.make({ id }))),
		ClickedDeleteTheme: ($, { id }) => $.run(send(ShellCommand.cases.DeleteTheme.make({ id }))),
		ClickedImportArcThemes: ($) => $.run(runAction("ImportArcThemes")),
	},
	subscriptions: ({ model }) => [
		Subscription.make(
			"browserState",
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.states)).pipe(
				Stream.map((state) => ThemeEditorMessage.ChangedBrowserState({ state })),
			),
		),
		isOpen(model.browser) &&
			HtmlSubscription.onDocument("keydown", ({ key }) =>
				key === "Escape" ? ThemeEditorMessage.PressedEscape() : undefined,
			),
	],
	view: (h, model) => {
		const leaving = !isOpen(model.browser)
		const browser = leaving ? model.leaving : model.browser
		if (browser === null) return h.div.class("te-layer")
		const { backdrop } = shownTheme(browser)
		return h.div
			.class(
				"te-layer",
				"shown",
				browser.sidebarSide === "Right" && "sidebar-right",
				leaving && "leaving",
			)
			.style({
				...themeStyle(backdrop),
				"--page-side": `${browser.sidebarVisible || browser.sidebarFloating ? browser.sidebarWidth : CONTENT_INSET}px`,
				"--page-inset": `${CONTENT_INSET}px`,
				"--page-top": `${pageTopOf(browser.addressBar)}px`,
			})
			.children(
				BlankPage(h, backdrop),
				h.div.class("te-outside").on("pointerdown", ThemeEditorMessage.PressedOutside()),
				Popover(h, model, browser),
			)
	},
})

export const ThemeEditor = ThemeEditorNoDeps.pipe(
	Component.provide(
		Layer.mergeAll(WaitForExit.layer, RollDice.layer, SendShellCommand.layer).pipe(
			Layer.provideMerge(ShellBridge.layer),
		),
	),
)
