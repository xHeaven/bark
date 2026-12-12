import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { LittleArcId } from "@bark/protocol"
import "./styles.css"

const root = document.getElementById("app")
if (root === null) throw new Error("index.html has no #app element")

// Each window loads just its own entry point. The shell sets the query for an overlay, floating sidebar, Little Arc
// toolbar, or detached mod command. The main window loads without a view parameter.
const search = new URLSearchParams(location.search)
const view = search.get("view")
if (view !== null) document.documentElement.dataset.view = view

const mount = Effect.gen(function* () {
	if (view === "overlay") {
		const { Overlay } = yield* Effect.promise(() => import("./Overlay.ts"))
		return yield* Layer.launch(BrowserHost.mount(Overlay, {}, root))
	}
	if (view === "mod") {
		const { ModWindow } = yield* Effect.promise(() => import("./ModWindow.ts"))
		return yield* Layer.launch(
			BrowserHost.mount(
				ModWindow,
				{ id: search.get("id") ?? "", command: search.get("command") ?? "" },
				root,
			),
		)
	}
	if (view === "little") {
		const { LittleArc } = yield* Effect.promise(() => import("./LittleArc.ts"))
		return yield* Layer.launch(
			BrowserHost.mount(LittleArc, { id: LittleArcId.make(search.get("id") ?? "") }, root),
		)
	}
	const { App } = yield* Effect.promise(() => import("./App.ts"))
	return yield* Layer.launch(BrowserHost.mount(App, { floating: view === "sidebar" }, root))
})

Effect.runFork(mount)
