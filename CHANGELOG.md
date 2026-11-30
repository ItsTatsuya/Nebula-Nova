# Changelog

All notable changes to Nebula Nova are listed here.

## 4.1.0

- Smoother compact sidebar. The tab hover glow now slides on the GPU compositor instead of being re-rendered on the main thread every frame. It's only created on the tab under the pointer, and tab backgrounds fade just their colour. Hovering through the sidebar now uses about 27% less main-thread CPU (measured in Zen at 144 Hz).
- Context menus open like the URL bar results: each row fades in and settles from 95% scale, one after another.
- The hover glow no longer fades out when the pointer leaves a tab; it still fades in.
- New setting: **Glass intensity** (Light, Balanced, Strong). Balanced keeps using **Blur strength** and **Color boost**, so saved values carry over. Light frosts less and tints more; Strong frosts more and tints less. Custom colors are left alone.
- New setting: **Keep the hover glow still**, for tabs, URL bar results and pinned extensions.
- Fixed: with transparent browsing on, the compact sidebar no longer flashes from glass to black over Settings. It used plain glass while sliding, then switched to a solid backing once it stopped, so every hover over the Settings tab ended in a visible snap to black. The backing used to be pure black and also ran its own blur, which made the glass look different while the sidebar was open, even over ordinary websites.
  - While Settings, or another built-in page that is see-through with transparent browsing (such as about:addons or about:config), is the selected tab, the sidebar now stays dark the whole time, sliding and settled, so page text never shows through it.
  - On every other page, including sites like Reddit, the sidebar is plain glass throughout and does not change while it is open.
  - The dark backing uses Zen's own window background (`#1b1b1b`, or `#ebebeb` in light mode) instead of pure black, and adds no extra blur.
- Fixed: the color swatches in Nebula Nova's settings also appear when Zen 1.25 opens Settings in its own window. Before, they only appeared in a Settings tab.

### Development

- The project now uses npm instead of Bun: `npm install`, `npm run lint`, `npm run check:config`, and `npm test` for the configuration audit, invariants and property tests. The pre-commit hook and the pull request workflow run the same commands, and `package-lock.json` replaces `bun.lock`.

## 4.0.0

Built for Zen 1.24.

- Glass follows Zen 1.24's new rendering path, so the compact sidebar, URL bar and library blur the page again.
- The find bar and the open URL bar are now see-through glass instead of solid panels.
- Glance and split-view buttons get dark glass.
- With transparent browsing on (`browser.tabs.allow_transparent_browser`, used by Transparent Zen and Zen Internet), the sidebar, URL bar, find bar, library and Glance glass no longer show sharp page text through them, and Settings pop-ups are frosted.
- Opening the URL bar now dims and zooms the page instead of blurring it, which uses noticeably less GPU. The old look is still available as **Blur (heavier on the GPU)**.
- New setting: **Show the icon glow behind the selected Essential** (Zen's `zen.theme.essentials-favicon-bg`).
- Lighter on the CPU and GPU: no per-frame URL bar tracking, no duplicate blur on the URL bar, and the loading animation no longer restyles the window on every tab change.
- Fixed: the downloads preview no longer slides under the page, downloads show one "open in folder" button (Zen's own), and extensions dropped above the pins in Customize Toolbar stay there.
- Renamed from Zen-Nebula to Nebula Nova.
- Reorganized the settings by what they change (Appearance, Tabs and sidebar, Toolbar, Motion and media), with clearer labels. Settings that don't apply stay hidden: the font name until a system font is chosen, the artwork style until artwork is on, popup blur outside Windows, and colors until **Customize colors** is ticked. Saved settings carry over.
- With transparent browsing on, glass edges no longer darken, and the compact sidebar no longer shows a black edge while it slides in or out.
