/**
 * The top bar over the page (`TopBar` in `App.ts`, `.top-bar` in `styles.css`): its colours, from the
 * page's top edge, and where its address is, for the cards that hang from it.
 */
import {
	type BrowserState,
	CONTENT_INSET,
	type ThemeColor,
	TOP_BAR_HEIGHT,
	UNIFIED_BAR_HEIGHT,
} from "@bark/protocol"
import { Match } from "effect"
import { luminanceOf } from "./contrast.ts"

/** How far the bar's buttons stand in from its left end: `.top-bar`'s `padding-left`. */
const BAR_PADDING = 4
/**
 * With the sidebar hidden the bar starts at the window's edge, under the traffic lights, and its buttons
 * stand in past them: `.app.sidebar-hidden .top-bar`'s `padding-left`. Where the sidebar draws the
 * buttons (full screen, and off macOS) or none are shown there are none.
 */
const BAR_PADDING_UNDER_LIGHTS = 68
/**
 * Off macOS with the sidebar hidden, the window's own buttons lead the bar: three 28px, 2px apart, and the
 * bar's 2px gap after them (`CaptionButtons` in `App.ts`).
 */
const CAPTION_BUTTONS_WIDTH = 3 * 28 + 2 * 2 + 2
/** The sidebar toggle, Back, Forward and Reload, 28px each and 2px apart, then the address's 6px margin. */
const BUTTONS_WIDTH = 4 * 28 + 4 * 2 + 6
/** The address's height, centred in the bar. */
const ADDRESS_HEIGHT = 28
/**
 * Where the address in the sidebar is (`.sidebar .address`): its site's name 40px in, and its foot under
 * the 44px top row.
 */
const SIDEBAR_ADDRESS_ANCHOR = { x: 40, bottom: 82 }

/**
 * What the address shows after the host while the pointer is over it: the rest of the URL, its path,
 * query and fragment, or nothing for a site's front page and for an address that is not a web page's.
 */
export const addressPath = (url: string) => {
	const parsed = URL.parse(url)
	if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return ""
	const rest = `${parsed.pathname}${parsed.search}${parsed.hash}`
	return rest === "/" ? "" : rest
}

/** Whether text on `color` reads better dark than light: where black contrasts more than white. */
export const isLight = (color: ThemeColor) => {
	const l = luminanceOf(color)
	return (l + 0.05) / 0.05 > 1.05 / (l + 0.05)
}

/**
 * The bar's colours on a page whose top edge is `color`: the edge's own, with text and hovers that read
 * on it. A page with none known keeps the bar's colours from the stylesheet.
 */
export const barStyle = (color: ThemeColor | null): Record<string, string> => {
	if (color === null) return {}
	const light = isLight(color)
	const ink = light ? "0 0 0" : "255 255 255"
	// Mid-tones need solid ink. Move their hover towards the paper so it preserves contrast.
	const luminance = luminanceOf(color)
	const extreme = light ? luminance > 0.62 : luminance < 0.045
	const wash = extreme ? ink : light ? "255 255 255" : "0 0 0"
	return {
		"--bar": color,
		"--bar-text": extreme ? `rgb(${ink} / 88%)` : `rgb(${ink})`,
		"--bar-muted": extreme ? `rgb(${ink} / 80%)` : `rgb(${ink})`,
		"--bar-hover": `rgb(${wash} / 8%)`,
		"--bar-pressed": `rgb(${wash} / 14%)`,
		"--accent": "var(--bar-text)",
		"--focus": "var(--bar-text)",
		"--card": "var(--bar-pressed)",
		"--bar-scheme": light ? "light" : "dark",
	}
}

/**
 * Where a card hangs from the address, in the window: a little way along the site's name, and the
 * address's bottom edge. With the address in the sidebar and the sidebar hidden there is nothing to hang
 * from, and the card sits detached at the page's top left.
 */
export const addressAnchor = (
	browser: Pick<
		BrowserState,
		"addressBar" | "sidebarVisible" | "sidebarWidth" | "sidebarSide" | "sidebarFloating" | "windowButtons"
	>,
	windowWidth = 1200,
): { readonly x: number; readonly bottom: number; readonly detached: boolean } =>
	Match.value(browser.addressBar).pipe(
		Match.when("Sidebar", () =>
			browser.sidebarVisible || browser.sidebarFloating
				? {
						...SIDEBAR_ADDRESS_ANCHOR,
						x:
							SIDEBAR_ADDRESS_ANCHOR.x +
							(browser.sidebarSide === "Right" ? windowWidth - browser.sidebarWidth : 0),
						detached: false,
					}
				: { x: CONTENT_INSET + 40, bottom: -5, detached: true },
		),
		Match.when("Unified", () => ({
			x: Math.round(windowWidth / 2),
			bottom: (UNIFIED_BAR_HEIGHT + ADDRESS_HEIGHT) / 2,
			detached: false,
		})),
		Match.when("TopBar", () => {
			const left = browser.sidebarVisible
				? (browser.sidebarSide === "Left" ? browser.sidebarWidth : CONTENT_INSET) + BAR_PADDING
				: CONTENT_INSET +
					Match.value(browser.windowButtons).pipe(
						Match.when("System", () => BAR_PADDING_UNDER_LIGHTS),
						Match.when("FullScreen", () => BAR_PADDING),
						Match.when("Windows", () => BAR_PADDING + CAPTION_BUTTONS_WIDTH),
						Match.when("Hidden", () => BAR_PADDING),
						Match.exhaustive,
					)
			return {
				x: left + BUTTONS_WIDTH + 32,
				bottom: CONTENT_INSET + (TOP_BAR_HEIGHT + ADDRESS_HEIGHT) / 2,
				detached: false,
			}
		}),
		Match.exhaustive,
	)
