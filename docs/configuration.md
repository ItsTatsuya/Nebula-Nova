# Nebula Nova configuration

Nebula Nova 4.3.0 is maintained by ItsTatsuya.

`preferences.json` is the source for labels, types, defaults and choices. The core script reads that same file at startup. `nebula/config.css` defines the visual tokens and fallback values for CSS-only use. Keep preference keys stable so installed users retain their choices.

## Standard

- Group settings by what they change, and keep every color in the Colors section (the exceptions are the custom folder color, which sits under **Folder color** and shows only with **Custom color**, the custom glow gradient, which sits under **Glow on hover** and shows only with **Custom**, and the selected tab's glow style and color, which sits under **Glow on the selected tab** and shows only with **Custom color**): Appearance, Tabs and sidebar, Toolbar, and Motion and media. Put an emoji on each group and subsection heading for easy scanning.
- Order light/dark pairs light first and keep them adjacent. Hide controls that depend on another setting with a `-moz-pref()` rule in `nebula/content/settings-visibility.css`, which Sine's dialog and Nebula's settings page share (the preset font, the custom font name, the artwork style, the selected tab's glow color, the custom folder color, and the color rows behind **Customize colors**). Sine `conditions` are not used: Sine evaluates them before the row is in the dialog, so the row shows on first open. Hide OS-specific controls with `disabledOn`. Use small `text` notes only where a label cannot carry the caveat.
- Use one separator per related set of controls, sentence-style labels, explicit defaults and `12px 0` control margins.
- Give every size a `unit`, `min` and `max`; the settings page draws its slider from them. They do not limit what can be typed. Keep each `-light` color directly before its `-dark` pair.
- Dropdown values remain stable; numeric choices appear in numeric order.
- Use paired light/dark colors (the custom glow is one gradient for both schemes, like Rainbow, and the selected tab's custom glow and the custom folder color are one color for both), CSS lengths for sizes, and percentages for saturation/grayscale.
- Add a consumer and update the audit whenever adding an option. Run `npm run check:config` and `npm run lint`.
- Settings corners follow [concentric radius geometry](https://interactively.info/article/perfect-nested-rounded-corners): Zen's settings pages draw one bordered card per group at the configured radius, and the rows inside subtract its `1px` border. Subtract the marketplace grid's extra `2px` inset from its card radius. Native joined rows subtract their border width; previews subtract their actual inset, clamped at zero. Independent controls, dialogs and surfaces with unequal or wide insets keep their own radius. Preserve native pane widths and spacing.
- Glass surfaces use `--nebula-color-glass`, `--nebula-glass-shadow` and `--nebula-glass`. Each backdrop blur costs a GPU pass at much the same price for any radius, so blur only surfaces that float over the page or other content, never glass on glass that is already blurred.
- Browser chrome corners use the scale in `nebula/config.css`. Surfaces such as tabs, cards, the URL bar, panels and the media player use `--nebula-border-radius`. Controls nested in a surface use `--nebula-radius-inner` (radius minus `4px`, at least `4px`). Containers that pad surfaces by `2px`, such as folders and split-view groups, use `--nebula-radius-outer`. Tiny badges use `--nebula-radius-small`. Do not write local offsets such as `calc(var(--nebula-border-radius) - 3px)`. The same file maps Firefox and Zen radius tokens onto this scale and sets `--zen-squircle-value: 1`, so native widgets follow the setting with round corners.

## Behavior and limits

- Custom fonts must be installed. Presets include system fallbacks, and the settings page marks the ones that are not installed. An empty or invalid custom family falls back to system UI.
- Invalid CSS inputs use the documented default without erasing the saved input. Changes to visual string preferences are also applied to Settings and the Bookmarks/History documents.
- Saved choices take precedence over startup defaults. The window-control placement and Essentials glow preferences belong to Zen (`zen.view.experimental-force-window-controls-left`, `zen.theme.essentials-favicon-bg`) and keep their native defaults.
- Website tint applies to browsers Zen marks transparent. Nebula does not enable transparent browsing itself.
- Pinned extension styling requires placing extensions beside the address bar as described in the README.
- Media artwork requires an active media session exposing artwork; the artwork style takes effect when media backgrounds are enabled.
- **Raise the media player by** adds space under the player, so it clears the footer when another mod or layout pushes it down. Negative lengths lower it. The core script also keeps the player's height in step with its card, which Zen measures only when the player first appears.
- Bookmarks visibility options operate when the bookmarks toolbar is enabled in Zen. Compact mode with its toolbar hidden retains Zen’s native behavior to avoid competing hover panels.
- Features that use `js/nebula.uc.js` (media artwork, the icon-color glow, the custom font bridge, popup blur, the settings page, search-suggestion toggle) need Sine to run the script. Sine runs scripts only for mods from its store, or when `sine.allow-unsafe-js` is on. A note at the top of the settings appears while it is off.
- Reduced-motion mode takes precedence over animation options.
- With the script running, the settings button in Sine's mod list opens `nebula/settings/settings.html`, a page built from `preferences.json`. `nebula/settings/preview.css` draws the window beside the settings with the theme's own tokens; it repeats the values of a few modules (glows, workspace buttons, page animations), so change them in both places. Without it, or on Sine versions that have no `chrome://sine/` package, Sine's own dialog opens from the same file. The page writes preferences directly, saves only valid values, and imports only known preferences of the right type.
- Reduced transparency (Windows turns it on with Energy Saver) and Zen's software-rendering fallback replace the glass with opaque surfaces, since blur is either unwanted or cannot sample the page.

## Preference audit

All 64 fields have explicit typed defaults and consumers. The automated audit checks that each field has a code consumer outside comments and a row in this table, dropdown variants, metadata, saved-value preservation, runtime defaults and CSS variable registration. GPU blur and native widget appearance still require a live Zen visual check.

| Group            | Preference                                         | Default                        | Consumer                                                                                                           |
| ---------------- | -------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Appearance       | `nebula-glass-preset`                              | `2`                            | `nebula/config.css`, `js/nebula.uc.js`, `nebula/content/settings-visibility.css`                                   |
| Appearance       | `var-nebula-glass-blur`                            | `"32px"`                       | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-glass-saturation`                      | `"140%"`                       | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `nebula-blur-popups`                               | `true`                         | `js/nebula.uc.js` (sets `widget.windows.mica.popups`, read by `general-ui.css`)                                    |
| Appearance       | `var-nebula-border-radius`                         | `"13px"`                       | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `nebula-nogaps-mod`                                | `false`                        | `nebula/modules/general-ui.css`                                                                                    |
| Appearance       | `nebula-tabs-no-shadow`                            | `false`                        | `nebula/modules/general-ui.css`                                                                                    |
| Appearance       | `nebula-ui-font`                                   | `"browser"`                    | `nebula/content/better-pdf.css`, `nebula/modules/ui-font.css`, `js/nebula.uc.js`                                   |
| Appearance       | `nebula-ui-font-custom-enable`                     | `false`                        | `nebula/content/better-pdf.css`, `nebula/modules/ui-font.css`, `js/nebula.uc.js`                                   |
| Appearance       | `nebula-ui-font-custom`                            | `""`                           | `nebula/modules/ui-font.css`, `js/nebula.uc.js`                                                                    |
| Appearance       | `nebula-ui-font-weight`                            | `"400"`                        | `nebula/content/better-pdf.css`, `nebula/modules/ui-font.css`, `js/nebula.uc.js`                                   |
| Appearance       | `nebula-show-color-settings`                       | `false`                        | `nebula/content/settings-visibility.css` (shows the color rows in the settings dialog)                             |
| Appearance       | `var-nebula-color-glass-light`                     | `"rgba(255, 255, 255, 0.4)"`   | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-color-glass-dark`                      | `"rgba(0, 0, 0, 0.4)"`         | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-ui-tint-light`                         | `"rgba(255, 255, 255, 0.2)"`   | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-ui-tint-dark`                          | `"rgba(0, 0, 0, 0.2)"`         | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-website-tint-light`                    | `"rgba(255, 255, 255, 0)"`     | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-website-tint-dark`                     | `"rgba(0, 0, 0, 0)"`           | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-color-shadow-light`                    | `"rgba(255, 255, 255, 0.055)"` | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-color-shadow-dark`                     | `"rgba(0, 0, 0, 0.55)"`        | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-tabs-default-light`                    | `"rgba(255, 255, 255, 0.25)"`  | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-tabs-default-dark`                     | `"rgba(0, 0, 0, 0.35)"`        | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-tabs-hover-light`                      | `"rgba(255, 255, 255, 0.35)"`  | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-tabs-hover-dark`                       | `"rgba(0, 0, 0, 0.45)"`        | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-tabs-selected-light`                   | `"rgba(255, 255, 255, 0.45)"`  | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-tabs-selected-dark`                    | `"rgba(0, 0, 0, 0.55)"`        | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-tabs-minimum-light`                    | `"rgba(255, 255, 255, 0.1)"`   | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Appearance       | `var-nebula-tabs-minimum-dark`                     | `"rgba(0, 0, 0, 0.2)"`         | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Tabs and sidebar | `nebula-glow-gradient`                             | `1`                            | `nebula/modules/pinned-extensions.css`, `nebula/modules/tab-styles.css`, `nebula/modules/urlbar.css`               |
| Tabs and sidebar | `var-nebula-glow-color-1`                          | `"#ff8a00"`                    | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Tabs and sidebar | `var-nebula-glow-color-2`                          | `"#e52e71"`                    | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Tabs and sidebar | `var-nebula-glow-color-3`                          | `"#00c9ff"`                    | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Tabs and sidebar | `nebula-hover-glow-still`                          | `false`                        | `nebula/modules/tab-styles.css`, `nebula/modules/urlbar.css`, `nebula/modules/pinned-extensions.css`               |
| Tabs and sidebar | `nebula-active-tab-glow`                           | `0`                            | `nebula/modules/tab-styles.css`, `js/nebula.uc.js`                                                                 |
| Tabs and sidebar | `nebula-active-tab-glow-style`                     | `0`                            | `nebula/modules/tab-styles.css`, `nebula/content/settings-visibility.css`                                          |
| Tabs and sidebar | `var-nebula-active-tab-glow-color`                 | `"#00c9ff"`                    | `nebula/config.css`, `nebula/modules/tab-styles.css`, `js/nebula.uc.js`, `nebula/content/settings-visibility.css`  |
| Tabs and sidebar | `nebula-pinned-tabs-bg`                            | `false`                        | `nebula/modules/tab-folders.css`, `nebula/modules/tab-styles.css`                                                  |
| Tabs and sidebar | `nebula-disable-container-styling`                 | `false`                        | `nebula/modules/tab-styles.css`                                                                                    |
| Tabs and sidebar | `nebula-folder-styling`                            | `false`                        | `nebula/modules/tab-folders.css`                                                                                   |
| Tabs and sidebar | `nebula-folder-color`                              | `0`                            | `nebula/modules/tab-folders.css`, `nebula/content/settings-visibility.css`                                         |
| Tabs and sidebar | `var-nebula-folder-color`                          | `"#4f8cff"`                    | `nebula/config.css`, `nebula/modules/tab-folders.css`, `js/nebula.uc.js`, `nebula/content/settings-visibility.css` |
| Tabs and sidebar | `var-nebula-essentials-width`                      | `"60px"`                       | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Tabs and sidebar | `nebula-essentials-gray-icons`                     | `false`                        | `nebula/modules/essentials.css`                                                                                    |
| Tabs and sidebar | `zen.theme.essentials-favicon-bg`                  | `true`                         | `nebula/modules/essentials.css`                                                                                    |
| Tabs and sidebar | `nebula-workspace-style`                           | `1`                            | `nebula/modules/workspace-buttons.css`                                                                             |
| Tabs and sidebar | `var-nebula-workspace-grayscale`                   | `"100%"`                       | `nebula/config.css`, `js/nebula.uc.js`                                                                             |
| Tabs and sidebar | `nebula-remove-workspace-indicator`                | `false`                        | `nebula/modules/workspace-buttons.css`                                                                             |
| Toolbar          | `nebula-macos-style-buttons`                       | `false`                        | `nebula/modules/topbar-buttons.css`                                                                                |
| Toolbar          | `zen.view.experimental-force-window-controls-left` | `false`                        | `nebula/modules/topbar-buttons.css`                                                                                |
| Toolbar          | `nebula-hide-search-suggestions`                   | `false`                        | `js/nebula.uc.js`                                                                                                  |
| Toolbar          | `nebula-turn-off-zen-menu-icon`                    | `false`                        | `nebula/modules/topbar-buttons.css`                                                                                |
| Toolbar          | `nebula-pinned-extensions-mod`                     | `false`                        | `nebula/modules/pinned-extensions.css`                                                                             |
| Toolbar          | `nebula-bookmarks-autohide`                        | `0`                            | `nebula/modules/sidebar.css` (ignored with Single toolbar)                                                         |
| Motion and media | `nebula-tab-switch-animation`                      | `1`                            | `nebula/modules/tab-animations.css`                                                                                |
| Motion and media | `nebula-tab-loading-animation`                     | `1`                            | `nebula/modules/tab-animations.css`                                                                                |
| Motion and media | `nebula-urlbar-animation`                          | `1`                            | `nebula/modules/urlbar.css`                                                                                        |
| Motion and media | `nebula-disable-menu-animations`                   | `false`                        | `nebula/modules/general-ui.css`, `js/nebula.uc.js`                                                                 |
| Motion and media | `nebula-default-sound-style`                       | `1`                            | `nebula/modules/sound-icon.css`                                                                                    |
| Motion and media | `nebula-media-background-enabled`                  | `false`                        | `js/nebula.uc.js`                                                                                                  |
| Motion and media | `nebula-media-background-style`                    | `"blur"`                       | `nebula/modules/miniplayer.css`, `js/nebula.uc.js`                                                                 |
| Motion and media | `var-nebula-media-player-offset`                   | `"0px"`                        | `nebula/config.css`, `nebula/modules/miniplayer.css`, `js/nebula.uc.js`                                            |
| Motion and media | `nebula-pip-square-corners`                        | `false`                        | `nebula/modules/better-pip.css`                                                                                    |

## Advanced `about:config` options

These options have no Sine control. Set them as booleans in `about:config`; they are not part of the preference audit above. `nebula/modules/better-pip.css` reads the Picture-in-Picture options and `nebula/content/better-pdf.css` reads the PDF viewer option, which keeps the name of the Natsumi PDF styles it came from. `npm run check:config` fails if CSS reads a `nebula` preference that is in neither table.

| Preference                              | Effect                                                                             |
| --------------------------------------- | ---------------------------------------------------------------------------------- |
| `nebula.pip.disabled`                   | Turns off Nebula's Picture-in-Picture styling entirely.                            |
| `nebula.pip.tinted-haze`                | Tints the haze background and controls with the primary color.                     |
| `nebula.pip.native-border-radius`       | Keeps the native window radius and tightens the control margins on narrow windows. |
| `natsumi.global.highlight-accent-color` | Colors text selection in the PDF viewer with the accent color.                     |

## Glass and blur reference

Since Zen 1.24 the compact sidebar's acrylic is painted on its background layer (`.zen-toolbar-background`), so Nebula puts its blur there and keeps `#titlebar` free of filters. A filter on `#titlebar` made it a backdrop root, which left nested glass such as the downloads preview nothing to sample. Nothing inside the sidebar may use `mix-blend-mode`: Gecko then renders the sidebar offscreen and the blur can no longer see the page. Content browsers get the layering hint (`translate: 0; backface-visibility: hidden`) from `nebula/modules/general-ui.css` so chrome blur can sample web content.

The find bar, the open URL bar and the Glance controls are real glass with no opaque backing. The open URL bar uses one blur, on `.urlbar-background`, replacing Zen's own acrylic there.

When `browser.tabs.allow_transparent_browser` is on (as with the Transparent Zen mod or the Zen Internet add-on), pages can be see-through, which would leave the sidebar glass showing sharp page text. In that mode every chrome glass surface over the page (sidebar, library panel, downloads preview, open URL bar, find bar and Glance buttons) uses an SVG filter that adds an opaque floor under the blur, because Gecko skips CSS filter functions after a `url()` filter. The library panel and downloads preview use it at all times, because they also cover the sidebar, where the window itself is see-through. Over opaque pages it looks the same as the plain blur. The floor color stands in for the system backdrop behind the window, and `nebula/config.css` picks the light or dark one the way Zen picks its window scheme. `js/nebula.uc.js` generates that filter from the glass blur and saturation settings; `nebula/filters/glass-underlay.svg` (32px, 140%) is the fallback when the script is not running or the blur is not in `px`.
