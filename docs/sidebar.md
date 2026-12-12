# The sidebar and relaunching

## The sidebar

As in Arc: Favorites (an icon grid) and Pinned tabs sit above the divider and are saved to `sidebar.json`
in the profile; Today tabs below it are saved there too, open newest first, and go to the Archive when cleared or left unseen. Drag tabs between the three, or
right-click one for its menu. A Favorite or Pinned tab can be given its own name with **Rename Tab…** in
its menu (or by double-clicking a Pinned tab), shown in place of its page's title and saved with it in
`sidebar.json` (`name`); Enter keeps it, Escape the old one, and an empty name goes back to the page's
title, as does moving the tab to Today. Drag the sidebar's inner edge to resize it (double-click for the default width).

In **Settings → General → Layout**, choose **Left** (the default) or **Right** for **Sidebar position**.
**⌘S** shows or hides the sidebar. **Auto-hide sidebar** is off by default.

With auto-hide on, press **⌘S** to hide the sidebar, then move the pointer to that edge of the window.
The sidebar slides over the page without resizing it. **Reveal delay** sets how long to hover, from
**Instant** to **500 ms** (initially **150 ms**). Leave the panel and it slides away after a quarter of a
second. Press **⌘S** while hidden or hovering to dock it. The next **⌘S** hides it and enables hover again.

⌘D pins or unpins the tab, ⇧⌘C copies its URL (⌥⇧⌘C as a
Markdown link) and says so in a toast at the page's foot, ⇧⌘2 copies a screenshot of it, ⌘1 to ⌘8 go to the
tab at that place (⌘9 to the last), and ⌃1 to ⌃9 to the profile at that place. As in Arc and Chrome, ⇧⌘R
reloads without the cache, ⌘+, ⌘- and ⌘0 zoom, ⌥⌘U views the page’s source and ⌘P prints. ⌘/ (or Help ▸ Keyboard Shortcuts) lists them all, searchable.

## Across launches

Quitting, relaunching or updating brings the window back as it was: every tab, Favorite, Pinned and
Today, in its place, with its groups, splits and folders, and the tab on screen shown again. Each tab
comes back asleep and wakes where it was, with up to 50 pages of Back and Forward either side (their
addresses and titles, not form or scroll state). The tabs ⇧⌘T can bring back are kept too, in
`closed-tabs.json`. The Private profile does not come back: nothing of it was kept (see [Profiles](profiles.md)).
