# Performance benchmark

`scripts/benchmark.mjs` compares two copies of the theme in a real Zen window and reports what each one costs in GPU time, CPU time, repaints, layout work, startup time and memory. It runs on Windows only, because it reads GPU time from Windows' own counters.

## Run it

You need Zen, a Zen profile with Sine in it, and Node 22 or later. Your own profile is only read, to copy Sine from it.

```
git clone https://github.com/ItsTatsuya/Nebula-Nova old
git -C old checkout d98b501
npm run benchmark -- --a old --b . --baseline --out results.json
```

`d98b501` is the 4.2.4 release. Close games, videos and other browsers first, and leave the computer alone until it finishes. The options are listed at the top of the script.

To see how much of a result is noise, compare a copy with itself: `--a . --b .` should report no clear difference.

## What is measured

Every scenario starts from the same six plain tabs in compact mode and lasts the same number of seconds.

| Name       | What happens                                                            |
| ---------- | ----------------------------------------------------------------------- |
| `idle`     | A still page, sidebar hidden, nothing touched                           |
| `sidebar`  | The compact sidebar stays open over a page that never stops moving      |
| `player`   | The same, while another tab plays sound and the media player shows      |
| `hover`    | The pointer crosses the tabs, 20 moves a second                         |
| `urlbar`   | The address bar opens with a search, then closes, twice a second in all |
| `tabs`     | The selected tab changes four times a second                            |
| `library`  | The library stays open over the moving page                             |
| `settings` | Zen's settings scroll up and down                                       |

- **GPU time** is how long Zen's GPU process kept the 3D engine busy, in milliseconds per second. 10 ms/s is 1% of the GPU.
- **CPU time** covers the browser window's process and the GPU process, not the web pages.
- **Window repaints** counts the updates the browser window sent to the compositor. Animations that run on the compositor alone do not add to it.
- **Boxes laid out** counts the boxes the window had to lay out again.

## How it stays fair

- Each copy gets a new, empty profile with Sine and nothing else. Settings are at their defaults.
- Pages are local files, so no network is involved.
- The window is always 1600 by 900 and Zen draws at 60 frames a second, whatever the monitor does.
- The window sits outside the screen, away from the real pointer.
- The first two launches of each profile build caches and finish background work, and are not counted. Every later launch is a new process, and the order alternates, so slow drift such as heat affects both copies alike.
- Actions follow a clock. A slower copy does not get less work.
- The script stops if the theme did not load, if it loaded in the run without a theme, if the media player did not show, or if there was nothing to scroll.

## Reading the result

Each figure is the median of the launches. The range beside it is where the real change lies, with 95% confidence, found by resampling the launches. When that range includes zero, the script says there is no clear difference, however large the percentage looks. Changes under 3%, or under half a millisecond per second, are called negligible.

Compare results from one computer only. GPU time depends on the graphics card and on the clock speed it picks: a card that slows down while there is little to do takes longer for the same work. Short bursts, as in `urlbar` and `tabs`, can land on either side of such a switch and give figures that differ by a factor of two between launches of the same copy, so read those rows with care. Desktop effects that Windows draws, such as the acrylic behind menus, happen outside Zen and are not counted.

## 4.3.0 against 4.2.4

Measured on 22 December 2026 in Zen 1.27.1b on Windows 11 with a Ryzen 7 5700X and an RTX 4060 Ti, dark mode, `--repeats 6 --seconds 4`. Figures are 4.2.4 to 4.3.0 in milliseconds per second.

| Scenario         | GPU, transparent off  | GPU, transparent on   | CPU, transparent off  | CPU, transparent on   |
| ---------------- | --------------------- | --------------------- | --------------------- | --------------------- |
| Sidebar          | 121 to 119, no change | 143 to 145, no change | 137 to 138, no change | 149 to 150, no change |
| Sidebar + player | 140 to 119 (**-15%**) | 160 to 149 (**-7%**)  | 222 to 174 (**-22%**) | 237 to 187 (**-21%**) |
| Library          | 136 to 153 (**+13%**) | 153 to 154, no change | 113 to 119 (**+5%**)  | 118 to 118, no change |
| Zen's settings   | 41 to 50 (**+21%**)   | 101 to 65 (**-35%**)  | 177 to 183, no change | 190 to 185, no change |

"No change" means no clear difference. The `idle`, `hover`, `urlbar` and `tabs` scenarios, startup time and memory showed no clear difference that held up in both runs. The library costs more with transparent browsing off because its glass now always has an opaque floor, which stops sharp text showing through it. Scrolling Zen's settings costs more there because the search box moved from Zen's header into the menu: with that one rule removed, 4.3.0 costs the same as 4.2.4.
