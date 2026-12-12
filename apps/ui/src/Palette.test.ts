/**
 * Typing into the palette, fuzzed: whatever is typed or deleted, and whatever the history completes it
 * to, the field stays the one element that has focus and shows exactly what was typed. A completion that
 * appears or goes mid-typing once replaced the field, which lost focus and took no more keys.
 */
import {
	type BrowserState,
	DEFAULT_PROFILE_ID,
	DEFAULT_THEME_ID,
	type History,
	PRESET_THEMES,
	type Tab,
	TabId,
} from "@bark/protocol"
import { Html } from "@effect/ui/html"
import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { Arbitrary, Effect, Layer, Schema, Stream } from "effect"
import { describe, expect, it } from "vitest"
import { WaitForExit } from "./overlay-exit.ts"
import { PaletteNoDeps } from "./Palette.ts"
import { SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"

const tab = (id: string, title: string, url: string): Tab => ({
	id: TabId.make(id),
	url,
	title,
	zone: "Today",
	folder: null,
	favicon: null,
	tint: null,
	color: null,
	loading: false,
	canGoBack: false,
	canGoForward: false,
	audible: false,
	muted: false,
	problem: null,
	waking: false,
	asleep: false,
	snapshot: null,
	certificateError: false,
	name: null,
})

const tabs = [tab("1", "Effect UI", "https://github.com/Effect-TS/ui"), tab("2", "Arc", "https://arc.net/")]

const browser: BrowserState = {
	profiles: [
		{
			id: DEFAULT_PROFILE_ID,
			name: "Personal",
			themeId: DEFAULT_THEME_ID,
			icon: { _tag: "Glyph", name: "home" },
			tabs,
			activeTabId: TabId.make("1"),
			private: false,
		},
	],
	activeProfileId: DEFAULT_PROFILE_ID,
	tabs,
	activeTabId: TabId.make("1"),
	extensions: [],
	extensionInstall: null,
	sidebarVisible: true,
	sidebarSide: "Left",
	sidebarAutoHide: false,
	sidebarDelay: 150,
	sidebarFloating: false,
	sidebarWidth: 260,
	addressBar: "TopBar",
	overlay: { _tag: "Palette", mode: "NewTab" },
	site: null,
	prompt: null,
	signIn: null,
	arcImport: null,
	chromiumImport: null,
	supportsExtensions: true,
	themes: PRESET_THEMES,
	themeId: DEFAULT_THEME_ID,
	appearance: "Light",
	downloads: [],
	groups: [],
	mods: [],
	liveFolders: [],
	archive: { after: "12Hours", tabs: [] },
	closedTabs: 0,
	folders: [],
	renamingFolder: null,
	renamingTab: null,
	splits: [],
	agent: { enabled: true, clients: 0, driving: [] },
	nowPlaying: [],
	peek: null,
	menu: null,
	littleArcs: [],
	defaultBrowser: true,
	defaultBrowserRoute: "Direct",
	usageSharing: true,
	usageAsked: true,
	update: { version: "1.0.0", status: { _tag: "Idle" }, manual: false },
	toast: null,
	windowButtons: "System",
	windowOpacity: 1,
	windowTranslucency: "Live",
	confirmQuit: true,
	searchEngine: { _tag: "Google" },
	appIcon: "Default",
}

/** A shell that sends nothing and takes every command: the test sends the palette its state itself. */
const TestShellBridge = Layer.succeed(
	ShellBridge,
	ShellBridge.of({
		states: Stream.never,
		histories: Stream.never,
		send: () => Effect.void,
		sendNow: () => undefined,
	}),
)

/**
 * Sites whose names share their first letters, so typed text often completes, the completion changes as
 * it is typed, and it goes when the text stops matching.
 */
const SITES = [
	"github.com",
	"gitlab.com",
	"gist.github.com",
	"google.com",
	"news.ycombinator.com",
	"arc.net",
	"example.com",
]
const PATHS = ["", "/", "/a", "/abc", "/Effect-TS/ui", "/search?q=x"]

const HistoryEntryInput = Schema.Struct({
	site: Schema.Literals(SITES),
	path: Schema.Literals(PATHS),
	www: Schema.Boolean,
	visits: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
	lastVisit: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
})

/** The keys typed: the sites' own letters, so completions keep matching, and some that end them. */
const KEYS = Array.from(new Set([...SITES.join(""), ..."/ .?=-AGX"]))

/** One edit to the field: a key typed at the end, a character deleted, or the whole field cleared. */
const Edit = Schema.Union([
	Schema.Struct({ _tag: Schema.tag("Type"), key: Schema.Literals(KEYS) }),
	Schema.Struct({ _tag: Schema.tag("Delete") }),
	Schema.Struct({ _tag: Schema.tag("Clear") }),
])
type Edit = typeof Edit.Type

const Case = Schema.Struct({
	history: Schema.Array(HistoryEntryInput).check(Schema.isMaxLength(12)),
	edits: Schema.Array(Edit).check(Schema.isMinLength(1), Schema.isMaxLength(40)),
})
type Case = typeof Case.Type

const historyOf = (input: Case["history"]): History =>
	input.map(({ site, path, www, visits, lastVisit }) => ({
		url: `https://${www ? "www." : ""}${site}${path}`,
		title: site,
		favicon: null,
		lastVisit,
		visits,
	}))

const apply = (value: string, edit: Edit) =>
	Schema.is(Edit.members[0])(edit)
		? { value: value + edit.key, inputType: "insertText" }
		: Schema.is(Edit.members[1])(edit)
			? { value: value.slice(0, -1), inputType: "deleteContentBackward" }
			: { value: "", inputType: "deleteContentBackward" }

const field = HtmlLocator.role("combobox", { name: "Search or enter URL" })

/**
 * Opens the palette on the history, types the edits into its field as a browser would, and fails at the
 * first edit after which the field is no longer the element it opened with or doesn't show what was typed.
 */
const typeInto = ({ history, edits }: Case) => {
	// The element the palette last focused, as a browser would keep it: a field that is replaced loses it.
	let focused: unknown = undefined
	const TestHtmlHost = Layer.succeed(
		Html.Host,
		Html.Host.of({
			focus: (element) => {
				focused = element
			},
			blur: () => {
				focused = undefined
			},
			scrollIntoView: () => undefined,
			measure: () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0 }),
			select: () => undefined,
			requestSubmit: () => false,
			showPicker: () => false,
		}),
	)
	return Effect.gen(function* () {
		const root = yield* TestHost.mount(PaletteNoDeps, {})
		yield* TestHost.settle
		root.send({ _tag: "ChangedHistory", history: historyOf(history) })
		root.send({ _tag: "ChangedBrowserState", state: browser })
		yield* TestHost.settle
		const input = root.get(field)
		if (focused !== input) return yield* Effect.fail("opening the palette didn't focus its field")
		let typed = ""
		for (const [at, edit] of edits.entries()) {
			const next = apply(typed, edit)
			typed = next.value
			// The user edits the field, then the browser tells the palette.
			if (input._tag === "Element") input.props.value = typed
			Locator.fire(input, "input", { ...next, composing: false, checked: false, files: [] })
			yield* TestHost.settle
			const now = root.get(field)
			if (now !== input) {
				return yield* Effect.fail(`edit ${at} (${JSON.stringify(edit)}) replaced the field`)
			}
			const shown = now._tag === "Element" ? now.props.value : undefined
			if (shown !== typed || root.model()?.query !== typed) {
				return yield* Effect.fail(
					`edit ${at} (${JSON.stringify(edit)}) left ${JSON.stringify(shown)}, not ${JSON.stringify(typed)}`,
				)
			}
		}
		return true
	}).pipe(
		Effect.scoped,
		Effect.provide(
			Layer.mergeAll(TestHost.layer(), TestHtmlHost, WaitForExit.layer, SendShellCommand.layer).pipe(
				Layer.provideMerge(TestShellBridge),
			),
		),
	)
}

const check = (cases: Arbitrary.Arbitrary<Case>, options: Arbitrary.CheckOptions) =>
	Effect.runPromise(Arbitrary.checkEffect(cases, typeInto, options)).then((result) => {
		expect(Arbitrary.formatCheckFailure(result)).toBeUndefined()
	})

describe("Palette typing", () => {
	it("keeps the field as a completion appears, changes and goes", () =>
		check(
			Arbitrary.Constant<Case>({
				history: [{ site: "github.com", path: "/", www: false, visits: 3, lastVisit: 1 }],
				edits: [
					{ _tag: "Type", key: "g" },
					{ _tag: "Type", key: "i" },
					{ _tag: "Type", key: "t" },
					{ _tag: "Type", key: "X" },
					{ _tag: "Delete" },
					{ _tag: "Type", key: "h" },
				],
			}),
			{ runs: 1 },
		))

	it(
		"keeps the field and the typed text through any edits, whatever the history completes",
		() => check(Arbitrary.schema(Case), { runs: 300, size: 40 }),
		60_000,
	)
})
