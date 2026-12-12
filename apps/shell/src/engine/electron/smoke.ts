import { ShellCommand, SIDEBAR_ANIMATION_MS } from "@bark/protocol"
import type { ExtensionPopup, Page } from "@bark/engine"
import { join } from "node:path"
import { mkdirSync, writeFileSync } from "node:fs"
import { profilePartition, privatePartition } from "./partition.ts"
import { app, session, webContents } from "electron"
import { Effect, Layer } from "effect"
import { developmentBrowser } from "../../runtime.ts"
import { Browser } from "../../browser.ts"
import { verifyBrowser } from "../smoke.ts"
import { ElectronDesktop } from "./ElectronDesktop.ts"
import { ElectronEngine } from "./ElectronEngine.ts"

const profile = process.env.BARK_PROFILE_DIR
if (!profile) throw new Error("Missing isolated smoke-test profile")
app.setPath("userData", profile)
const runtime = developmentBrowser().pipe(Layer.provideMerge(Layer.mergeAll(ElectronEngine, ElectronDesktop)))
/** Exercise the settings and the native panel against the page in an isolated profile. */
const verifySidebar = (ui: Page) =>
	Effect.gen(function* () {
		const browser = yield* Browser
		const view = (name: string) =>
			browser.window.views().find((v) => v.page.url().includes("view=" + name))?.page
		const settings = view("overlay")
		if (!settings) return yield* Effect.die("Missing settings view")
		const initial = browser.window.contentBounds()
		browser.window.setContentBounds({ ...initial, width: 720, height: 480 })
		browser.runUserAction("ShowSettings", "Ui")
		while (!(yield* settings.run(`!!document.querySelector('[aria-label="Auto-hide sidebar"]')`)))
			yield* Effect.sleep(30)
		yield* settings.run(`
			document.querySelector('[aria-label="Sidebar position"] button:last-child').click()
			document.querySelector('[aria-label="Auto-hide sidebar"]').click()
			true
		`)
		while (!(yield* settings.run(`!!document.querySelector('[aria-label="Reveal delay"]')`)))
			yield* Effect.sleep(30)
		yield* settings.run(`{
			const delay = document.querySelector('[aria-label="Reveal delay"]')
			delay.value = "0"
			delay.dispatchEvent(new Event('input', { bubbles: true }))
		}; true`)
		while (browser.state().sidebarDelay !== 0) yield* Effect.sleep(20)
		browser.run(ShellCommand.cases.CloseOverlay.make({}))
		const settled = Effect.sleep(SIDEBAR_ANIMATION_MS + 100)
		yield* settled
		if (
			!(yield* ui.run(
				"document.querySelector('.sidebar').getBoundingClientRect().right === innerWidth",
			))
		)
			return yield* Effect.die("Sidebar did not dock on the right")

		const toggle = () => browser.runUserAction("ToggleSidebar", "Ui")
		toggle()
		while (!view("sidebar")) yield* Effect.sleep(30)
		const side = view("sidebar")
		const native = webContents.getAllWebContents().find((w) => w.getURL().includes("view=sidebar"))
		if (!side || !native) return yield* Effect.die("Missing floating sidebar")
		while (!(yield* side.run("!!document.querySelector('.sidebar')"))) yield* Effect.sleep(30)
		yield* settled
		const tab = browser.activeTabId()
		const page = tab && browser.contentsOf(tab)
		if (!page) return yield* Effect.die("Missing page under the sidebar")
		yield* page.run("window.resizes = 0; window.addEventListener('resize',()=>window.resizes++); true")
		native.sendInputEvent({ type: "mouseMove", x: 3, y: 200 })
		while (!browser.state().sidebarFloating) yield* Effect.sleep(30)
		yield* settled
		if (browser.state().sidebarVisible || !(yield* side.run("!document.querySelector('.sidebar').inert")))
			return yield* Effect.die("Sidebar did not float")
		yield* side.run(`document.querySelector('[aria-label="New"]').click(); true`)
		while (browser.state().overlay?._tag !== "NewMenu") yield* Effect.sleep(30)
		const menu = browser.state().overlay
		if (
			menu?._tag !== "NewMenu" ||
			menu.anchor.x < browser.window.contentSize().width - browser.state().sidebarWidth
		)
			return yield* Effect.die("Menu was not anchored to the right sidebar")
		native.sendInputEvent({ type: "mouseLeave", x: -2, y: 200 })
		yield* settled
		if (!browser.state().sidebarFloating) return yield* Effect.die("Sidebar hid under its open menu")
		browser.run(ShellCommand.cases.CloseOverlay.make({}))
		while (browser.state().sidebarFloating) yield* Effect.sleep(30)
		yield* settled
		if ((yield* page.run("window.resizes")) !== 0) return yield* Effect.die("Hover resized the website")

		browser.run(ShellCommand.cases.SetSidebarSide.make({ side: "Left" }))
		browser.run(ShellCommand.cases.SetSidebarDelay.make({ ms: 500 }))
		const hover = (inside: boolean) => browser.run(ShellCommand.cases.HoverSidebar.make({ inside }))
		hover(true)
		hover(false)
		yield* Effect.sleep(550)
		if (browser.state().sidebarFloating)
			return yield* Effect.die("A cancelled hover still opened the sidebar")
		hover(true)
		yield* Effect.sleep(200)
		if (browser.state().sidebarFloating) return yield* Effect.die("The reveal delay was ignored")
		while (!browser.state().sidebarFloating) yield* Effect.sleep(30)
		toggle()
		if (!browser.state().sidebarVisible || browser.state().sidebarFloating)
			return yield* Effect.die("Toggle did not dock the floating sidebar")
		browser.run(ShellCommand.cases.SetSidebarAutoHide.make({ enabled: false }))
		toggle()
		hover(true)
		yield* Effect.sleep(550)
		if (browser.state().sidebarFloating || view("sidebar"))
			return yield* Effect.die("Hover still active after disabling auto-hide")
		toggle()
		browser.window.setContentBounds(initial)
		yield* settled
		console.log("Electron sidebar smoke passed: settings, hover without resize, cancellation and docking")
	})

const start = performance.now()
const verify = Effect.gen(function* () {
	const ui = yield* verifyBrowser(start)
	const browser = yield* Browser
	yield* verifySidebar(ui)
	const fixture = join(profile, "fixture")
	mkdirSync(fixture)
	writeFileSync(
		join(fixture, "manifest.json"),
		JSON.stringify({
			name: "Bark smoke",
			manifest_version: 3,
			version: "1.0",
			action: { default_title: "Smoke action", default_popup: "popup.html" },
		}),
	)
	writeFileSync(join(fixture, "popup.html"), "<title>Smoke popup</title>")
	const extensions = session.fromPartition(profilePartition(browser.session().profile)).extensions
	const { id } = yield* Effect.promise(() => extensions.loadExtension(fixture))
	browser.setExtensionPinned(id, true)
	let opened: ExtensionPopup | undefined
	const stop = browser.onPopup((_, popup) => {
		if (popup.extension === id) {
			opened = popup
			popup.hold()
		}
	})
	while (!(yield* ui.run("document.querySelector('.extension-action')?.title === 'Smoke action'")))
		yield* Effect.sleep(30)
	yield* ui.run("document.querySelector('.extension-action').click();true")
	while (!opened || opened.page.title() !== "Smoke popup" || opened.page.isLoading())
		yield* Effect.sleep(30)
	opened.close()
	stop()
	extensions.removeExtension(id)
	while (yield* ui.run("!!document.querySelector('.extension-action')")) yield* Effect.sleep(30)
	console.log("Electron extension smoke passed: load, pin, title, click, popup and unload")
	browser.runUserAction("NewPrivateProfile", "Ui")
	while (!browser.privateOnScreen()) yield* Effect.sleep(15)
	const temporary = session.fromPartition(privatePartition(browser.session().profile))
	const listeners = temporary.listenerCount("will-download")
	if (!listeners) return yield* Effect.die("Missing download subscription")
	browser.runUserAction("ClosePrivateProfile", "Ui")
	while (browser.privateOnScreen() || temporary.listenerCount("will-download") >= listeners)
		yield* Effect.sleep(15)
	console.log("Electron private profile released its download listener")
})
Effect.runPromise(verify.pipe(Effect.provide(runtime), Effect.timeout("40 seconds"))).then(
	() => app.exit(0),
	(error) => {
		console.error(error)
		app.exit(1)
	},
)
