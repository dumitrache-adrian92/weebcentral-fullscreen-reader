# Paged Reader Fullscreen / Fit to Viewport Script For WeebCentral

This is a user script for WeebCentral that locks the active manga page to fullscreen/fits it to the browser viewport.
This is useful if you prefer reading in paged modes (not webtoon style scrolling) and want the manga pages to fit perfectly instead of having to ever scroll.

Press F to toggle, or Escape to exit.

![Demo](assets/demo.gif)

## Installation

1. Install a userscript manager such as **Tampermonkey**, **Violentmonkey**, or **Userscripts** (Safari).
2. Install `weebcentral-fullscreen.user.js` from [Greasy Fork](https://greasyfork.org/en/scripts/613481-weeb-central-paged-reader-fullscreen-fit-to-viewport) or directly from the [raw GitHub URL](https://raw.githubusercontent.com/dumitrache-adrian92/weebcentral-fullscreen-reader/refs/heads/main/weebcentral-fullscreen.user.js).

## Development & Testing

Requires Node.js and Playwright's Chromium browser.

```bash
npm install
npx playwright install chromium
npm run test:all
```

Tests live in `tests/` and inject the raw `weebcentral-fullscreen.user.js` directly into realistic HTML fixtures (single-page, double-page and nested wrapper variants, stacking-context and containing-block traps, HTMX swaps, missing `<main>`, long-strip detection, page-flip tracking, chapter-to-chapter handoff, keyboard handling, scroll restoration, duplicate injection, and blocked `sessionStorage`).
