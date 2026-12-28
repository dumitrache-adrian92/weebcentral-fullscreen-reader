import path from 'node:path';
import { test, expect } from '@playwright/test';

const SCRIPT_PATH = path.resolve(import.meta.dirname, '..', 'weebcentral-fullscreen.user.js');

function svgPage(width, height, fill = '#4f46e5', label = 'PAGE') {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
        <rect width="100%" height="100%" fill="${fill}"/>
        <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#fff" font-size="48" font-family="sans-serif">${label}</text>
    </svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const TEST_URL = 'https://weebcentral.com/chapters/test-chapter';

async function setupPage(page, html, { enabled = false } = {}) {
    await page.route(TEST_URL, (route) => {
        route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html><head><meta charset="utf-8"></head><body>${html}</body></html>`,
        });
    });

    await page.goto(TEST_URL, { waitUntil: 'load' });
    await page.waitForFunction(() =>
        Array.from(document.images).every((img) => img.complete),
    );
    await page.addScriptTag({ path: SCRIPT_PATH });

    if (enabled) {
        const btn = page.locator('#wc-fit-toggle-btn');
        if (await btn.isVisible()) {
            await btn.click();
        }
    }
}

test('single-page mode fits manga page to viewport and covers screen', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#2563eb', 'SINGLE');
    await setupPage(page, `
        <header style="height: 80px; position: sticky; top: 0; z-index: 100; background: red;">Header</header>
        <main style="padding: 20px;">
            <section id="reader">
                <img id="page-1" src="${imgUrl}" style="width: 800px; height: 1200px;" alt="Page 1">
            </section>
        </main>
        <footer style="height: 200px;">Footer</footer>
    `);

    const btn = page.locator('#wc-fit-toggle-btn');
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute('type', 'button');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    await expect(btn).toHaveAttribute('data-state', 'off');

    await btn.click();

    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    await expect(btn).toHaveAttribute('data-state', 'active');
    await expect(btn).toContainText('ON');

    const metrics = await page.evaluate(() => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const reader = document.querySelector('#reader');
        const img = document.querySelector('#page-1');
        const rRect = reader.getBoundingClientRect();
        const iRect = img.getBoundingClientRect();
        const centerHit = document.elementFromPoint(vw / 2, vh / 2);
        const btnRect = document.querySelector('#wc-fit-toggle-btn').getBoundingClientRect();
        const btnHit = document.elementFromPoint(btnRect.left + btnRect.width / 2, btnRect.top + btnRect.height / 2);
        return {
            vw,
            vh,
            rRect: { w: rRect.width, h: rRect.height, top: rRect.top, left: rRect.left },
            iRect: { w: iRect.width, h: iRect.height, top: iRect.top, bottom: iRect.bottom, left: iRect.left, right: iRect.right },
            centerTag: centerHit?.id,
            btnHitId: btnHit?.id,
            bodyOverflow: getComputedStyle(document.body).overflow,
            bg: getComputedStyle(reader).backgroundColor,
        };
    });

    expect(metrics.rRect.w).toBe(metrics.vw);
    expect(metrics.rRect.h).toBe(metrics.vh);
    expect(metrics.iRect.top).toBeGreaterThanOrEqual(0);
    expect(metrics.iRect.left).toBeGreaterThanOrEqual(0);
    expect(metrics.iRect.bottom).toBeLessThanOrEqual(metrics.vh + 0.5);
    expect(metrics.iRect.right).toBeLessThanOrEqual(metrics.vw + 0.5);
    // 800x1200 portrait at 1280x720 -> height 720, width 480
    expect(Math.round(metrics.iRect.h)).toBe(720);
    expect(Math.round(metrics.iRect.w)).toBe(480);
    expect(metrics.centerTag).toBe('page-1');
    expect(metrics.btnHitId).toBe('wc-fit-toggle-btn');
    expect(metrics.bodyOverflow).toBe('hidden');
    expect(metrics.bg).toBe('rgb(11, 11, 13)');
});

test('ignores tiny icons and hidden images when determining single vs double page', async ({ page }) => {
    const pageUrl = svgPage(800, 1200, '#059669', 'ONLY');
    const iconUrl = svgPage(32, 32, '#f59e0b', 'I');
    const hiddenUrl = svgPage(800, 1200, '#dc2626', 'HIDDEN');

    await setupPage(page, `
        <main>
            <section id="reader">
                <img id="icon" src="${iconUrl}" width="32" height="32" alt="icon">
                <img id="page-1" src="${pageUrl}" width="800" height="1200" alt="page">
                <img id="hidden" src="${hiddenUrl}" style="display: none;" alt="hidden">
            </section>
        </main>
    `, { enabled: true });

    const state = await page.evaluate(() => ({
        isDouble: document.querySelector('#reader').classList.contains('wc-fit-double'),
        pageMarked: document.querySelector('#page-1').classList.contains('wc-fit-page-img'),
        iconMarked: document.querySelector('#icon').classList.contains('wc-fit-page-img'),
        hiddenMarked: document.querySelector('#hidden').classList.contains('wc-fit-page-img'),
    }));

    expect(state.isDouble).toBe(false);
    expect(state.pageMarked).toBe(true);
    expect(state.iconMarked).toBe(false);
    expect(state.hiddenMarked).toBe(false);
});

test('double-page sibling images fit side by side within 50vw each', async ({ page }) => {
    const leftUrl = svgPage(1000, 1000, '#7c3aed', 'L');
    const rightUrl = svgPage(1000, 1000, '#db2777', 'R');

    await setupPage(page, `
        <main>
            <section id="reader">
                <img id="p1" src="${leftUrl}" width="1000" height="1000" alt="Left">
                <img id="p2" src="${rightUrl}" width="1000" height="1000" alt="Right">
            </section>
        </main>
    `, { enabled: true });

    const metrics = await page.evaluate(() => {
        const reader = document.querySelector('#reader');
        const r1 = document.querySelector('#p1').getBoundingClientRect();
        const r2 = document.querySelector('#p2').getBoundingClientRect();
        return {
            isDouble: reader.classList.contains('wc-fit-double'),
            vw: window.innerWidth,
            vh: window.innerHeight,
            r1: { l: r1.left, r: r1.right, t: r1.top, b: r1.bottom, w: r1.width, h: r1.height },
            r2: { l: r2.left, r: r2.right, t: r2.top, b: r2.bottom, w: r2.width, h: r2.height },
        };
    });

    expect(metrics.isDouble).toBe(true);
    expect(metrics.r1.w).toBeLessThanOrEqual(metrics.vw / 2 + 0.5);
    expect(metrics.r2.w).toBeLessThanOrEqual(metrics.vw / 2 + 0.5);
    expect(metrics.r1.r).toBeLessThanOrEqual(metrics.r2.l + 0.5);
    expect(metrics.r1.l).toBeGreaterThanOrEqual(0);
    expect(metrics.r2.r).toBeLessThanOrEqual(metrics.vw + 0.5);
    expect(metrics.r1.b).toBeLessThanOrEqual(metrics.vh + 0.5);
    expect(metrics.r2.b).toBeLessThanOrEqual(metrics.vh + 0.5);
});

test('double-page wrapped in <a> elements fits side by side without clipping', async ({ page }) => {
    const leftUrl = svgPage(1000, 1000, '#0284c7', 'L');
    const rightUrl = svgPage(1000, 1000, '#0d9488', 'R');

    await setupPage(page, `
        <main>
            <section id="reader">
                <a href="#prev"><img id="p1" src="${leftUrl}" width="1000" height="1000" alt="Left"></a>
                <a href="#next"><img id="p2" src="${rightUrl}" width="1000" height="1000" alt="Right"></a>
            </section>
        </main>
    `, { enabled: true });

    const metrics = await page.evaluate(() => {
        const reader = document.querySelector('#reader');
        const r1 = document.querySelector('#p1').getBoundingClientRect();
        const r2 = document.querySelector('#p2').getBoundingClientRect();
        return {
            isDouble: reader.classList.contains('wc-fit-double'),
            slotCount: document.querySelectorAll('.wc-fit-page-slot').length,
            vw: window.innerWidth,
            vh: window.innerHeight,
            r1: { l: r1.left, r: r1.right, w: r1.width, b: r1.bottom },
            r2: { l: r2.left, r: r2.right, w: r2.width, b: r2.bottom },
        };
    });

    expect(metrics.isDouble).toBe(true);
    expect(metrics.slotCount).toBe(2);
    expect(metrics.r1.w).toBeLessThanOrEqual(metrics.vw / 2 + 0.5);
    expect(metrics.r2.w).toBeLessThanOrEqual(metrics.vw / 2 + 0.5);
    expect(metrics.r1.r).toBeLessThanOrEqual(metrics.r2.l + 0.5);
    expect(metrics.r2.r).toBeLessThanOrEqual(metrics.vw + 0.5);
});

test('double-page nested inside a single group wrapper stays full width side by side', async ({ page }) => {
    const leftUrl = svgPage(900, 1200, '#9333ea', 'L');
    const rightUrl = svgPage(900, 1200, '#e11d48', 'R');

    await setupPage(page, `
        <main>
            <section id="reader">
                <div class="pair">
                    <img id="p1" src="${leftUrl}" width="900" height="1200" alt="Left">
                    <img id="p2" src="${rightUrl}" width="900" height="1200" alt="Right">
                </div>
            </section>
        </main>
    `, { enabled: true });

    const metrics = await page.evaluate(() => {
        const pair = document.querySelector('.pair');
        const r1 = document.querySelector('#p1').getBoundingClientRect();
        const r2 = document.querySelector('#p2').getBoundingClientRect();
        return {
            hasGroup: pair.classList.contains('wc-fit-page-group'),
            hasSlot: pair.classList.contains('wc-fit-page-slot'),
            r1: { w: r1.width, h: r1.height, r: r1.right },
            r2: { w: r2.width, h: r2.height, l: r2.left },
        };
    });

    expect(metrics.hasGroup).toBe(true);
    expect(metrics.hasSlot).toBe(false);
    // 900x1200 at 720px tall -> 540px wide each (would shrink if wrongly capped at 50vw for the whole group)
    expect(Math.round(metrics.r1.w)).toBe(540);
    expect(Math.round(metrics.r2.w)).toBe(540);
    expect(metrics.r1.r).toBeLessThanOrEqual(metrics.r2.l + 0.5);
});

test('overcomes ancestor stacking-context and transform traps', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#16a34a', 'SAFE');
    await setupPage(page, `
        <header style="position: fixed; top: 0; left: 0; right: 0; height: 80px; z-index: 500; background: orange;">Top</header>
        <main id="trap-main" style="position: relative; z-index: 1; transform: translateZ(0); isolation: isolate; filter: brightness(1);">
            <section id="reader">
                <img id="page-1" src="${imgUrl}" width="800" height="1200" alt="Page">
            </section>
        </main>
    `, { enabled: true });

    const metrics = await page.evaluate(() => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const reader = document.querySelector('#reader');
        const main = document.querySelector('#trap-main');
        const rRect = reader.getBoundingClientRect();
        return {
            vw,
            vh,
            rRect: { top: rRect.top, left: rRect.left, w: rRect.width, h: rRect.height },
            centerHitId: document.elementFromPoint(vw / 2, vh / 2)?.id,
            topHitTag: document.elementFromPoint(vw / 2, 10)?.tagName,
            ancestorMarked: main.classList.contains('wc-fit-ancestor'),
        };
    });

    expect(metrics.ancestorMarked).toBe(true);
    expect(metrics.rRect).toEqual({ top: 0, left: 0, w: metrics.vw, h: metrics.vh });
    expect(metrics.centerHitId).toBe('page-1');
    expect(metrics.topHitTag).not.toBe('HEADER');
});

test('falls back when <main> is missing and avoids sections containing <nav>', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#0ea5e9', 'FALLBACK');
    await setupPage(page, `
        <div role="main">
            <section id="outer-with-chrome">
                <nav><a href="#prev">Prev</a></nav>
                <div id="inner-pages">
                    <img id="page-1" src="${imgUrl}" width="800" height="1200" alt="Page">
                </div>
            </section>
        </div>
    `, { enabled: true });

    const result = await page.evaluate(() => ({
        outerActive: document.querySelector('#outer-with-chrome').classList.contains('wc-fit-active-reader'),
        innerActive: document.querySelector('#inner-pages').classList.contains('wc-fit-active-reader'),
    }));

    expect(result.outerActive).toBe(false);
    expect(result.innerActive).toBe(true);
});

test('hides toggle and disables feature in webtoon/long-strip chapters', async ({ page }) => {
    const p = (label) => svgPage(800, 1200, '#64748b', label);
    await setupPage(page, `
        <main>
            <section id="strip-reader">
                <img src="${p('1')}" width="800" height="1200" alt="1">
                <img src="${p('2')}" width="800" height="1200" alt="2">
                <img src="${p('3')}" width="800" height="1200" alt="3">
            </section>
        </main>
    `, { enabled: true });

    const btn = page.locator('#wc-fit-toggle-btn');
    await expect(btn).toBeHidden();
    await expect(btn).toBeDisabled();
    await expect(btn).toHaveAttribute('aria-hidden', 'true');
    await expect(btn).toHaveAttribute('aria-disabled', 'true');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    await expect(btn).toHaveAttribute('data-state', 'long-strip');

    const state = await page.evaluate(() => ({
        readerActive: document.querySelector('#strip-reader').classList.contains('wc-fit-active-reader'),
        htmlFitMode: document.documentElement.classList.contains('wc-fit-mode'),
        bodyFitMode: document.body.classList.contains('wc-fit-mode'),
        bodyOverflow: getComputedStyle(document.body).overflow,
    }));
    expect(state).toEqual({
        readerActive: false,
        htmlFitMode: false,
        bodyFitMode: false,
        bodyOverflow: 'visible',
    });

    // Keyboard toggle is ignored while disabled
    await page.keyboard.press('f');
    await expect(btn).toBeHidden();
    await expect(btn).toHaveAttribute('data-state', 'long-strip');
});

test('hides toggle when long-strip pages are wrapped in separate sections', async ({ page }) => {
    const p = (label) => svgPage(800, 1200, '#475569', label);
    await setupPage(page, `
        <main>
            <section id="s1"><img src="${p('1')}" width="800" height="1200" alt="1"></section>
            <section id="s2"><img src="${p('2')}" width="800" height="1200" alt="2"></section>
            <section id="s3"><img src="${p('3')}" width="800" height="1200" alt="3"></section>
        </main>
    `, { enabled: false });

    const btn = page.locator('#wc-fit-toggle-btn');
    await expect(btn).toBeHidden();
    await expect(btn).toHaveAttribute('data-state', 'long-strip');
    const anyActive = await page.evaluate(() => document.querySelectorAll('.wc-fit-active-reader').length);
    expect(anyActive).toBe(0);
});

test('shows toggle when switching from long-strip to paged mode and hides again on switch back', async ({ page }) => {
    const p = (label) => svgPage(800, 1200, '#2563eb', label);
    await setupPage(page, `
        <main id="host">
            <section id="strip">
                <img src="${p('1')}" width="800" height="1200" alt="1">
                <img src="${p('2')}" width="800" height="1200" alt="2">
                <img src="${p('3')}" width="800" height="1200" alt="3">
            </section>
        </main>
    `, { enabled: false });

    const btn = page.locator('#wc-fit-toggle-btn');
    await expect(btn).toBeHidden();
    await expect(btn).toHaveAttribute('data-state', 'long-strip');

    // Switch to single-page mode
    await page.evaluate(async (url) => {
        const host = document.querySelector('#host');
        host.innerHTML = `<section id="single"><img src="${url}" width="800" height="1200" alt="1"></section>`;
        const img = host.querySelector('img');
        if (!img.complete) await new Promise((res) => { img.onload = res; });
        document.dispatchEvent(new Event('htmx:afterSettle'));
    }, p('1'));

    await expect(btn).toBeVisible();
    await expect(btn).toBeEnabled();
    await expect(btn).toHaveAttribute('data-state', 'off');
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'active');
    await expect(page.locator('#single')).toHaveClass(/wc-fit-active-reader/);

    // Switch back to long-strip while enabled -> hides toggle and disables fit mode
    await page.evaluate(async (url) => {
        const host = document.querySelector('#host');
        host.innerHTML = `
            <section id="strip-2">
                <img src="${url}" width="800" height="1200" alt="1">
                <img src="${url}" width="800" height="1200" alt="2">
                <img src="${url}" width="800" height="1200" alt="3">
            </section>
        `;
        await Promise.all(Array.from(host.querySelectorAll('img')).map((img) =>
            img.complete ? Promise.resolve() : new Promise((res) => { img.onload = res; }),
        ));
        document.dispatchEvent(new Event('htmx:afterSettle'));
    }, p('2'));

    await expect(btn).toBeHidden();
    await expect(btn).toHaveAttribute('data-state', 'long-strip');

    // Switch back to paged mode -> keeps current in-session enabled state
    await page.evaluate(async (url) => {
        const host = document.querySelector('#host');
        host.innerHTML = `<section id="single-2"><img src="${url}" width="800" height="1200" alt="1"></section>`;
        const img = host.querySelector('img');
        if (!img.complete) await new Promise((res) => { img.onload = res; });
        document.dispatchEvent(new Event('htmx:afterSettle'));
    }, p('1'));

    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute('data-state', 'active');
    await expect(page.locator('#single-2')).toHaveClass(/wc-fit-active-reader/);
});

test('updates on HTMX swap and clears stale state when reader disappears', async ({ page }) => {
    const singleUrl = svgPage(800, 1200, '#2563eb', 'ONE');
    const doubleUrl = svgPage(900, 1000, '#db2777', 'TWO');

    await setupPage(page, `
        <main id="host">
            <section id="reader-1">
                <img src="${singleUrl}" width="800" height="1200" alt="Page 1">
            </section>
        </main>
    `, { enabled: true });

    await expect(page.locator('#reader-1')).toHaveClass(/wc-fit-active-reader/);

    // Simulate HTMX replacing the reader with a double-page spread
    await page.evaluate(async (url) => {
        const host = document.querySelector('#host');
        host.innerHTML = `
            <section id="reader-2">
                <img src="${url}" width="900" height="1000" alt="L">
                <img src="${url}" width="900" height="1000" alt="R">
            </section>
        `;
        await Promise.all(Array.from(host.querySelectorAll('img')).map((img) =>
            img.complete ? Promise.resolve() : new Promise((res) => { img.onload = res; }),
        ));
        document.dispatchEvent(new Event('htmx:afterSettle'));
    }, doubleUrl);

    await expect(page.locator('#reader-2')).toHaveClass(/wc-fit-active-reader/);
    await expect(page.locator('#reader-2')).toHaveClass(/wc-fit-double/);

    // Simulate reader disappearing completely
    await page.evaluate(() => {
        document.querySelector('#host').innerHTML = '<p>Loading next chapter...</p>';
        document.dispatchEvent(new Event('htmx:afterSettle'));
    });

    await expect(page.locator('#wc-fit-toggle-btn')).toHaveAttribute('data-state', 'waiting');
    const overflow = await page.evaluate(() => getComputedStyle(document.body).overflow);
    expect(overflow).not.toBe('hidden');
});

test('keyboard shortcuts respect inputs, contentEditable, modifiers, repeat, and Escape', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#4f46e5', 'KEYS');
    await setupPage(page, `
        <main>
            <input id="text-input" type="text">
            <div id="editable" contenteditable="true">edit</div>
            <section id="reader">
                <img src="${imgUrl}" width="800" height="1200" alt="Page">
            </section>
        </main>
    `);

    const btn = page.locator('#wc-fit-toggle-btn');

    // Ignored inside input
    await page.locator('#text-input').focus();
    await page.keyboard.press('f');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');

    // Ignored inside contentEditable
    await page.locator('#editable').focus();
    await page.keyboard.press('f');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');

    // Blur and test modifiers
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Control+f');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');

    // Ignored on repeat
    await page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', repeat: true }));
    });
    await expect(btn).toHaveAttribute('aria-pressed', 'false');

    // Regular F toggles ON
    await page.keyboard.press('f');
    await expect(btn).toHaveAttribute('aria-pressed', 'true');

    // Escape exits
    await page.keyboard.press('Escape');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
});

test('preserves scroll position across toggling fit mode on and off', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#0f766e', 'SCROLL');
    await setupPage(page, `
        <div style="height: 600px;">Top spacer</div>
        <main>
            <section id="reader">
                <img src="${imgUrl}" width="800" height="1200" alt="Page">
            </section>
        </main>
        <div style="height: 1000px;">Bottom spacer</div>
    `);

    await page.evaluate(() => window.scrollTo(0, 420));
    await page.waitForFunction(() => Math.round(window.scrollY) === 420);

    await page.locator('#wc-fit-toggle-btn').click();
    await expect(page.locator('#wc-fit-toggle-btn')).toHaveAttribute('data-state', 'active');
    const whileOn = await page.evaluate(() => window.scrollY);
    expect(whileOn).toBe(0);

    await page.locator('#wc-fit-toggle-btn').click();
    await expect(page.locator('#wc-fit-toggle-btn')).toHaveAttribute('data-state', 'off');
    await page.waitForFunction(() => Math.round(window.scrollY) === 420);
});

test('always starts off on load even if localStorage has a previous true value', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#334155', 'OFF');
    await page.route(TEST_URL, (route) => {
        route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html><head><meta charset="utf-8"></head><body>
                <main>
                    <section id="reader">
                        <img src="${imgUrl}" width="800" height="1200" alt="Page">
                    </section>
                </main>
            </body></html>`,
        });
    });
    await page.addInitScript(() => {
        window.localStorage.setItem('wc_fit_viewport_enabled', 'true');
    });

    await page.goto(TEST_URL, { waitUntil: 'load' });
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });

    const btn = page.locator('#wc-fit-toggle-btn');
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    await expect(btn).toHaveAttribute('data-state', 'off');
    await expect(page.locator('#reader')).not.toHaveClass(/wc-fit-active-reader/);

    // Toggling ON works for the current page without re-enabling on reload
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'active');

    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });

    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    await expect(btn).toHaveAttribute('data-state', 'off');
});

test('updates fit state when switching pages via class="hidden" inside the same section', async ({ page }) => {
    const p1 = svgPage(800, 1200, '#2563eb', 'P1');
    const p2 = svgPage(800, 1200, '#16a34a', 'P2');
    const p3 = svgPage(800, 1200, '#db2777', 'P3');

    await setupPage(page, `
        <style>.hidden { display: none; }</style>
        <main>
            <section id="reader">
                <img id="p1" src="${p1}" width="800" height="1200" alt="Page 1">
                <img id="p2" src="${p2}" width="800" height="1200" class="hidden" alt="Page 2">
                <img id="p3" src="${p3}" width="800" height="1200" class="hidden" alt="Page 3">
            </section>
        </main>
    `, { enabled: true });

    await expect(page.locator('#p1')).toHaveClass(/wc-fit-page-img/);
    await expect(page.locator('#p2')).not.toHaveClass(/wc-fit-page-img/);

    // Flip to page 2 by toggling Tailwind-style hidden class
    await page.evaluate(() => {
        document.querySelector('#p1').classList.add('hidden');
        document.querySelector('#p2').classList.remove('hidden');
    });

    await expect(page.locator('#p1')).not.toHaveClass(/wc-fit-page-img/);
    await expect(page.locator('#p2')).toHaveClass(/wc-fit-page-img/);
    await expect(page.locator('#reader')).not.toHaveClass(/wc-fit-double/);

    const p2Rect = await page.locator('#p2').boundingBox();
    expect(Math.round(p2Rect.height)).toBe(720);
    expect(Math.round(p2Rect.width)).toBe(480);

    // Flip to double-page spread (p2 + p3)
    await page.evaluate(() => {
        document.querySelector('#p3').classList.remove('hidden');
    });
    await expect(page.locator('#reader')).toHaveClass(/wc-fit-double/);
    await expect(page.locator('#p2')).toHaveClass(/wc-fit-page-img/);
    await expect(page.locator('#p3')).toHaveClass(/wc-fit-page-img/);
});

test('moves active reader when switching pages via display:none on separate wrapper divs', async ({ page }) => {
    const p1 = svgPage(800, 1200, '#2563eb', 'W1');
    const p2 = svgPage(800, 1200, '#ea580c', 'W2');

    await setupPage(page, `
        <main>
            <section id="reader">
                <nav><button type="button">Page 1 / 2</button></nav>
                <div id="w1"><img id="p1" src="${p1}" width="800" height="1200" alt="Page 1"></div>
                <div id="w2" style="display: none;"><img id="p2" src="${p2}" width="800" height="1200" alt="Page 2"></div>
            </section>
        </main>
    `, { enabled: true });

    await expect(page.locator('#w1')).toHaveClass(/wc-fit-active-reader/);
    await expect(page.locator('#w2')).not.toHaveClass(/wc-fit-active-reader/);

    // Site hides #w1 and reveals #w2
    await page.evaluate(() => {
        document.querySelector('#w1').style.display = 'none';
        document.querySelector('#w2').style.display = '';
    });

    await expect(page.locator('#w1')).not.toHaveClass(/wc-fit-active-reader/);
    await expect(page.locator('#w2')).toHaveClass(/wc-fit-active-reader/);
    await expect(page.locator('#p2')).toHaveClass(/wc-fit-page-img/);

    const centerHitId = await page.evaluate(() =>
        document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)?.id,
    );
    expect(centerHitId).toBe('p2');
});

test('ignores opacity-0 preloaded images so they do not trigger long-strip mode', async ({ page }) => {
    const p = (label) => svgPage(800, 1200, '#0ea5e9', label);
    await setupPage(page, `
        <main>
            <section id="reader">
                <img id="p1" src="${p('1')}" width="800" height="1200" alt="1">
                <img id="preload-1" src="${p('2')}" width="800" height="1200" style="opacity: 0; position: fixed;" alt="2">
                <img id="preload-2" src="${p('3')}" width="800" height="1200" style="opacity: 0; position: fixed;" alt="3">
            </section>
        </main>
    `, { enabled: false });

    const btn = page.locator('#wc-fit-toggle-btn');
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute('data-state', 'off');
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'active');
    await expect(page.locator('#reader')).not.toHaveClass(/wc-fit-double/);
    await expect(page.locator('#p1')).toHaveClass(/wc-fit-page-img/);
    await expect(page.locator('#preload-1')).not.toHaveClass(/wc-fit-page-img/);
});

test('carries fit state across chapter-to-chapter navigation only, not reload or series entry', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#4f46e5', 'CH');
    const pages = {
        'https://weebcentral.com/series/test-series': '<main><a id="start-ch" href="/chapters/ch-1">Start</a></main>',
        'https://weebcentral.com/chapters/ch-1': `
            <main>
                <section id="reader">
                    <img src="${imgUrl}" width="800" height="1200" alt="Page">
                    <a id="next-ch" href="/chapters/ch-2" style="color: white; margin-left: 16px;">Next</a>
                </section>
            </main>
        `,
        'https://weebcentral.com/chapters/ch-2': `
            <main>
                <section id="reader">
                    <img src="${imgUrl}" width="800" height="1200" alt="Page">
                    <a id="next-ch" href="/chapters/ch-3" style="color: white; margin-left: 16px;">Next</a>
                </section>
            </main>
        `,
        'https://weebcentral.com/chapters/ch-3': `
            <main>
                <section id="reader"><img src="${imgUrl}" width="800" height="1200" alt="Page"></section>
            </main>
        `,
    };

    await page.route('https://weebcentral.com/**', (route) => {
        const body = pages[route.request().url()];
        if (body) {
            route.fulfill({
                status: 200,
                contentType: 'text/html; charset=utf-8',
                body: `<!doctype html><html><head><meta charset="utf-8"></head><body>${body}</body></html>`,
            });
        } else {
            route.abort();
        }
    });

    async function loadScript() {
        await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
        await page.addScriptTag({ path: SCRIPT_PATH });
    }

    // 1. Opening ch-1 from series page starts OFF even if a stale handoff exists
    await page.goto('https://weebcentral.com/series/test-series', { waitUntil: 'load' });
    await page.evaluate(() => {
        window.sessionStorage.setItem(
            'wc_fit_viewport_chapter_handoff',
            JSON.stringify({ from: '/chapters/ch-99' }),
        );
    });
    await Promise.all([
        page.waitForURL('https://weebcentral.com/chapters/ch-1'),
        page.locator('#start-ch').click(),
    ]);
    await loadScript();
    const btn = page.locator('#wc-fit-toggle-btn');
    await expect(btn).toHaveAttribute('data-state', 'off');

    // 2. Enabling on ch-1 and navigating to ch-2 via link sticks ON
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'active');
    await Promise.all([
        page.waitForURL('https://weebcentral.com/chapters/ch-2'),
        page.locator('#next-ch').click(),
    ]);
    await loadScript();
    await expect(btn).toHaveAttribute('data-state', 'active');
    await expect(page.locator('#reader')).toHaveClass(/wc-fit-active-reader/);

    // 3. Reloading ch-2 resets to OFF
    await page.reload({ waitUntil: 'load' });
    await loadScript();
    await expect(btn).toHaveAttribute('data-state', 'off');

    // 4. Enabling on ch-2 and navigating to ch-3 via JS (referrer only) sticks ON
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'active');
    await Promise.all([
        page.waitForURL('https://weebcentral.com/chapters/ch-3'),
        page.evaluate(() => {
            window.location.href = '/chapters/ch-3';
        }),
    ]);
    await loadScript();
    await expect(btn).toHaveAttribute('data-state', 'active');
});

test('does not carry fit state to next chapter after turning it off', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#0f766e', 'OFF');
    await page.route('https://weebcentral.com/chapters/**', (route) => {
        route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html><head><meta charset="utf-8"></head><body>
                <main>
                    <a id="next-ch" href="/chapters/ch-b">Next</a>
                    <section id="reader"><img src="${imgUrl}" width="800" height="1200" alt="Page"></section>
                </main>
            </body></html>`,
        });
    });

    await page.goto('https://weebcentral.com/chapters/ch-a', { waitUntil: 'load' });
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });

    const btn = page.locator('#wc-fit-toggle-btn');
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'active');
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'off');

    await Promise.all([
        page.waitForURL('https://weebcentral.com/chapters/ch-b'),
        page.locator('#next-ch').click(),
    ]);
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });

    await expect(btn).toHaveAttribute('data-state', 'off');
});

test('carries fit state across chapter navigation when referrer is stripped (link fallback)', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#7c3aed', 'NOREF');
    await page.route('https://weebcentral.com/chapters/**', (route) => {
        route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html><head><meta charset="utf-8"></head><body>
                <main>
                    <section id="reader">
                        <img src="${imgUrl}" width="800" height="1200" alt="Page">
                        <a id="next-ch" href="/chapters/ch-2" rel="noreferrer" style="color: white; margin-left: 16px;">Next</a>
                    </section>
                </main>
            </body></html>`,
        });
    });

    await page.goto('https://weebcentral.com/chapters/ch-1', { waitUntil: 'load' });
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });

    const btn = page.locator('#wc-fit-toggle-btn');
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'active');

    await Promise.all([
        page.waitForURL('https://weebcentral.com/chapters/ch-2'),
        page.locator('#next-ch').click(),
    ]);
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });

    await expect(btn).toHaveAttribute('data-state', 'active');
});

test('carries fit state across JS button navigation even when Referrer-Policy is no-referrer', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#0284c7', 'BTNNAV');
    await page.route('https://weebcentral.com/**', (route) => {
        const url = route.request().url();
        const isCh1 = url.endsWith('/chapters/ch-1');
        const body = isCh1
            ? `<main><section id="reader">
                <img src="${imgUrl}" width="800" height="1200" alt="Page">
                <button id="next-btn" type="button" onclick="location.assign('/chapters/ch-2')">Next</button>
              </section></main>`
            : `<main><section id="reader">
                <img src="${imgUrl}" width="800" height="1200" alt="Page">
              </section></main>`;
        route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            headers: { 'Referrer-Policy': 'no-referrer' },
            body: `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"></head><body>${body}</body></html>`,
        });
    });

    await page.goto('https://weebcentral.com/chapters/ch-1', { waitUntil: 'load' });
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });

    const btn = page.locator('#wc-fit-toggle-btn');
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'active');

    await Promise.all([
        page.waitForURL('https://weebcentral.com/chapters/ch-2'),
        page.locator('#next-btn').click(),
    ]);
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });

    await expect(btn).toHaveAttribute('data-state', 'active');
    await expect(page.locator('#reader')).toHaveClass(/wc-fit-active-reader/);
});

test('ignores duplicate script injection without creating duplicate controls', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#4f46e5', 'ONCE');
    await setupPage(page, `
        <main>
            <section id="reader">
                <img src="${imgUrl}" width="800" height="1200" alt="Page">
            </section>
        </main>
    `);

    await page.addScriptTag({ path: SCRIPT_PATH });
    const counts = await page.evaluate(() => ({
        buttons: document.querySelectorAll('#wc-fit-toggle-btn').length,
        styles: document.querySelectorAll('#wc-fit-style').length,
    }));
    expect(counts).toEqual({ buttons: 1, styles: 1 });
});

test('handles blocked sessionStorage gracefully without breaking toggle', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#0f766e', 'NOSTORE');
    await page.route(TEST_URL, (route) => {
        route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html><head><meta charset="utf-8"></head><body>
                <main>
                    <section id="reader">
                        <img src="${imgUrl}" width="800" height="1200" alt="Page">
                    </section>
                </main>
            </body></html>`,
        });
    });
    await page.addInitScript(() => {
        Object.defineProperty(window, 'sessionStorage', {
            get() {
                throw new DOMException('Blocked', 'SecurityError');
            },
        });
    });

    await page.goto(TEST_URL, { waitUntil: 'load' });
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });

    const btn = page.locator('#wc-fit-toggle-btn');
    await expect(btn).toHaveAttribute('data-state', 'off');
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'active');
    await expect(page.locator('#reader')).toHaveClass(/wc-fit-active-reader/);
});

test('preserves pending HTMX chapter handoff target across unrelated htmx:afterSettle', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#7c3aed', 'HTMX');
    await page.route('https://weebcentral.com/**', (route) => {
        route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            headers: { 'Referrer-Policy': 'no-referrer' },
            body: `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"></head><body>
                <main>
                    <section id="reader">
                        <img src="${imgUrl}" width="800" height="1200" alt="Page">
                    </section>
                </main>
            </body></html>`,
        });
    });

    await page.goto('https://weebcentral.com/chapters/ch-1', { waitUntil: 'load' });
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });

    const btn = page.locator('#wc-fit-toggle-btn');
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'active');

    await page.evaluate(() => {
        document.dispatchEvent(new CustomEvent('htmx:configRequest', { detail: { path: '/chapters/ch-2' } }));
        // Simulate an unrelated background HTMX widget settling before navigation completes
        document.dispatchEvent(new Event('htmx:afterSettle'));
    });

    const handoff = await page.evaluate(() =>
        JSON.parse(window.sessionStorage.getItem('wc_fit_viewport_chapter_handoff')),
    );
    expect(handoff.from).toBe('/chapters/ch-1');
    expect(handoff.to).toBe('/chapters/ch-2');
    expect(typeof handoff.ts).toBe('number');
});

test('ignores opacity-0 ancestor wrappers around preloaded images', async ({ page }) => {
    const p = (label) => svgPage(800, 1200, '#0ea5e9', label);
    await setupPage(page, `
        <main>
            <section id="reader">
                <img id="p1" src="${p('1')}" width="800" height="1200" alt="1">
                <div style="opacity: 0; position: fixed; pointer-events: none;">
                    <img id="preload-1" src="${p('2')}" width="800" height="1200" alt="2">
                    <img id="preload-2" src="${p('3')}" width="800" height="1200" alt="3">
                </div>
            </section>
        </main>
    `, { enabled: true });

    await expect(page.locator('#wc-fit-toggle-btn')).toHaveAttribute('data-state', 'active');
    await expect(page.locator('#reader')).not.toHaveClass(/wc-fit-double/);
    await expect(page.locator('#p1')).toHaveClass(/wc-fit-page-img/);
    await expect(page.locator('#preload-1')).not.toHaveClass(/wc-fit-page-img/);
});

test('does not trigger long-strip for a smaller promo image inside <main>', async ({ page }) => {
    const pageUrl = svgPage(800, 1200, '#2563eb', 'PAGE');
    const promoUrl = svgPage(400, 300, '#f59e0b', 'PROMO');
    await setupPage(page, `
        <main>
            <section id="reader">
                <img id="p1" src="${pageUrl}" width="800" height="1200" alt="1">
                <img id="p2" src="${pageUrl}" width="800" height="1200" alt="2">
            </section>
            <div class="promo">
                <img id="promo" src="${promoUrl}" width="400" height="300" alt="Promo">
            </div>
        </main>
    `, { enabled: true });

    await expect(page.locator('#wc-fit-toggle-btn')).toBeVisible();
    await expect(page.locator('#wc-fit-toggle-btn')).toHaveAttribute('data-state', 'active');
    await expect(page.locator('#reader')).toHaveClass(/wc-fit-double/);
});

test('overcomes modern backdrop-filter, clip-path, and container-type ancestor traps', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#16a34a', 'TRAP');
    await setupPage(page, `
        <header style="position: fixed; top: 0; left: 0; right: 0; height: 80px; z-index: 500; background: orange;">Top</header>
        <main id="modern-trap" style="backdrop-filter: blur(4px); clip-path: inset(0px); container-type: inline-size;">
            <section id="reader">
                <img id="page-1" src="${imgUrl}" width="800" height="1200" alt="Page">
            </section>
        </main>
    `, { enabled: true });

    const metrics = await page.evaluate(() => {
        const reader = document.querySelector('#reader');
        const rRect = reader.getBoundingClientRect();
        return {
            ancestorMarked: document.querySelector('#modern-trap').classList.contains('wc-fit-ancestor'),
            rRect: { top: rRect.top, left: rRect.left, w: rRect.width, h: rRect.height },
            vw: window.innerWidth,
            vh: window.innerHeight,
            topHitTag: document.elementFromPoint(window.innerWidth / 2, 10)?.tagName,
        };
    });

    expect(metrics.ancestorMarked).toBe(true);
    expect(metrics.rRect).toEqual({ top: 0, left: 0, w: metrics.vw, h: metrics.vh });
    expect(metrics.topHitTag).not.toBe('HEADER');
});

test('double-page spread wrapped in two nested levels (.pair > a > img) fits side by side', async ({ page }) => {
    const pageUrl = svgPage(900, 1200, '#9333ea', 'NESTED');
    await setupPage(page, `
        <main>
            <section id="reader">
                <div class="pair">
                    <a class="slot" href="#prev" style="padding: 20px; width: 900px;"><img id="p1" src="${pageUrl}" width="900" height="1200" alt="L"></a>
                    <a class="slot" href="#next" style="padding: 20px; width: 900px;"><img id="p2" src="${pageUrl}" width="900" height="1200" alt="R"></a>
                </div>
            </section>
        </main>
    `, { enabled: true });

    const metrics = await page.evaluate(() => {
        const pair = document.querySelector('.pair');
        const slots = Array.from(document.querySelectorAll('.slot'));
        const r1 = document.querySelector('#p1').getBoundingClientRect();
        const r2 = document.querySelector('#p2').getBoundingClientRect();
        return {
            pairGroup: pair.classList.contains('wc-fit-page-group'),
            slotsMarked: slots.every((s) => s.classList.contains('wc-fit-page-slot')),
            vw: window.innerWidth,
            r1: { w: r1.width, r: r1.right },
            r2: { w: r2.width, l: r2.left, r: r2.right },
        };
    });

    expect(metrics.pairGroup).toBe(true);
    expect(metrics.slotsMarked).toBe(true);
    expect(Math.round(metrics.r1.w)).toBe(540);
    expect(Math.round(metrics.r2.w)).toBe(540);
    expect(metrics.r1.r).toBeLessThanOrEqual(metrics.r2.l + 0.5);
    expect(metrics.r2.r).toBeLessThanOrEqual(metrics.vw + 0.5);
});

test('double-page fallback fits both pages when a shared section includes <nav>', async ({ page }) => {
    const pageUrl = svgPage(1000, 1000, '#0284c7', 'SPREAD');
    await setupPage(page, `
        <main>
            <section id="reader">
                <nav><a href="#prev">Prev</a></nav>
                <div id="w1"><img id="p1" src="${pageUrl}" width="1000" height="1000" alt="L"></div>
                <div id="w2"><img id="p2" src="${pageUrl}" width="1000" height="1000" alt="R"></div>
            </section>
        </main>
    `, { enabled: true });

    const state = await page.evaluate(() => ({
        readerActive: document.querySelector('#reader').classList.contains('wc-fit-active-reader'),
        isDouble: document.querySelector('#reader').classList.contains('wc-fit-double'),
        navDisplay: getComputedStyle(document.querySelector('#reader > nav')).display,
        p1Marked: document.querySelector('#p1').classList.contains('wc-fit-page-img'),
        p2Marked: document.querySelector('#p2').classList.contains('wc-fit-page-img'),
    }));

    expect(state).toEqual({
        readerActive: true,
        isDouble: true,
        navDisplay: 'none',
        p1Marked: true,
        p2Marked: true,
    });
});

test('ignores F keydown during IME composition', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#4f46e5', 'IME');
    await setupPage(page, `
        <main>
            <section id="reader">
                <img src="${imgUrl}" width="800" height="1200" alt="Page">
            </section>
        </main>
    `);

    await page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', isComposing: true }));
    });
    await expect(page.locator('#wc-fit-toggle-btn')).toHaveAttribute('aria-pressed', 'false');
});

test('does not carry fit state through a long-strip chapter', async ({ page }) => {
    const imgUrl = svgPage(800, 1200, '#64748b', 'CH');
    const pages = {
        'https://weebcentral.com/chapters/ch-1': `
            <main><section id="reader">
                <img src="${imgUrl}" width="800" height="1200" alt="1">
                <a id="next-ch" href="/chapters/ch-2">Next</a>
            </section></main>
        `,
        'https://weebcentral.com/chapters/ch-2': `
            <main><section id="strip">
                <img src="${imgUrl}" width="800" height="1200" alt="1">
                <img src="${imgUrl}" width="800" height="1200" alt="2">
                <img src="${imgUrl}" width="800" height="1200" alt="3">
                <a id="next-ch" href="/chapters/ch-3">Next</a>
            </section></main>
        `,
        'https://weebcentral.com/chapters/ch-3': `
            <main><section id="reader">
                <img src="${imgUrl}" width="800" height="1200" alt="1">
            </section></main>
        `,
    };
    await page.route('https://weebcentral.com/chapters/**', (route) => {
        route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!doctype html><html><head><meta charset="utf-8"></head><body>${pages[route.request().url()]}</body></html>`,
        });
    });

    await page.goto('https://weebcentral.com/chapters/ch-1', { waitUntil: 'load' });
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });

    const btn = page.locator('#wc-fit-toggle-btn');
    await btn.click();
    await expect(btn).toHaveAttribute('data-state', 'active');

    await Promise.all([
        page.waitForURL('https://weebcentral.com/chapters/ch-2'),
        page.locator('#next-ch').click(),
    ]);
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });
    await expect(btn).toBeHidden();
    await expect(btn).toHaveAttribute('data-state', 'long-strip');

    await Promise.all([
        page.waitForURL('https://weebcentral.com/chapters/ch-3'),
        page.locator('#next-ch').click(),
    ]);
    await page.waitForFunction(() => Array.from(document.images).every((img) => img.complete));
    await page.addScriptTag({ path: SCRIPT_PATH });
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute('data-state', 'off');
});
