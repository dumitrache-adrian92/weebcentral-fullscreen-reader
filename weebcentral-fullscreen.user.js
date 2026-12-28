// ==UserScript==
// @name         Weeb Central - Paged Reader Fullscreen/Fit to Viewport
// @namespace    https://weebcentral.com/
// @version      1.2.1
// @description  Locks the active manga page to fullscreen/fits it to the browser viewport. Useful if you prefer reading in paged modes and want the manga pages to fit perfectly instead of having to scroll to fit. Press F to toggle, or Escape to exit.
// @license      MIT
// @homepageURL  https://github.com/dumitrache-adrian92/weebcentral-fullscreen-reader
// @supportURL   https://github.com/dumitrache-adrian92/weebcentral-fullscreen-reader/issues
// @match        https://weebcentral.com/chapters/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    if (document.getElementById('wc-fit-toggle-btn') || document.getElementById('wc-fit-style')) {
        return;
    }

    const HANDOFF_KEY = 'wc_fit_viewport_chapter_handoff';
    const HANDOFF_MAX_AGE_MS = 30000;
    const CHAPTER_PATH_RE = /^\/chapters\/[^/]+$/;
    const MIN_PAGE_AREA = 40000;
    const MIN_RENDERED_SIDE = 60;
    const MAX_PAGED_IMAGES = 2;
    const MIN_STRIP_AREA_RATIO = 0.3;
    const MIN_STRIP_WIDTH_RATIO = 0.5;
    const IMAGE_SCOPES = ['main img', '[role="main"] img', 'article img', 'img'];
    const DISALLOWED_DESCENDANTS = 'header, nav, footer, aside, form, textarea, [id*="comment" i], [class*="comment" i]';
    const DISALLOWED_LCA_DESCENDANTS = 'header, footer, aside, form, textarea, [id*="comment" i], [class*="comment" i]';
    const CHROME_ANCESTORS = 'header, nav, footer, aside, form, [id*="comment" i], [class*="comment" i]';
    const OBSERVER_OPTIONS = {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'src', 'srcset'],
    };

    function normalizePath(pathname) {
        return pathname.replace(/\/+$/, '') || '/';
    }

    function readHandoff() {
        try {
            const raw = sessionStorage.getItem(HANDOFF_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    }

    function readAndClearHandoff() {
        try {
            const raw = sessionStorage.getItem(HANDOFF_KEY);
            sessionStorage.removeItem(HANDOFF_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    }

    function writeHandoff(value) {
        try {
            if (value) {
                sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(value));
            } else {
                sessionStorage.removeItem(HANDOFF_KEY);
            }
        } catch {
            // Storage may be blocked by privacy settings or extensions.
        }
    }

    function syncChapterHandoff({ preservePendingTarget = false } = {}) {
        const currentPath = normalizePath(location.pathname);
        if (isEnabled && !isDisabledForMode && CHAPTER_PATH_RE.test(currentPath)) {
            if (preservePendingTarget) {
                const existing = readHandoff();
                if (
                    existing &&
                    typeof existing.from === 'string' &&
                    normalizePath(existing.from) === currentPath &&
                    typeof existing.to === 'string' &&
                    normalizePath(existing.to) !== currentPath &&
                    typeof existing.ts === 'number' &&
                    Date.now() - existing.ts <= HANDOFF_MAX_AGE_MS
                ) {
                    return;
                }
            }
            writeHandoff({ from: currentPath });
        } else {
            writeHandoff(null);
        }
    }

    function shouldCarryOverFromPreviousChapter() {
        const handoff = readAndClearHandoff();
        const currentPath = normalizePath(location.pathname);
        if (!handoff || !handoff.from) {
            return false;
        }
        const fromPath = normalizePath(handoff.from);
        if (fromPath === currentPath) {
            return false;
        }
        if (!CHAPTER_PATH_RE.test(currentPath) || !CHAPTER_PATH_RE.test(fromPath)) {
            return false;
        }

        const navEntry = performance.getEntriesByType?.('navigation')?.[0];
        if (navEntry && navEntry.type !== 'navigate') {
            return false;
        }

        if (document.referrer) {
            try {
                const ref = new URL(document.referrer);
                if (ref.origin === location.origin && normalizePath(ref.pathname) === fromPath) {
                    return true;
                }
            } catch {
                // Fall through to target handoff check below.
            }
        }

        // Fallback when referrer is stripped (e.g. Referrer-Policy: no-referrer/origin)
        return (
            typeof handoff.to === 'string' &&
            normalizePath(handoff.to) === currentPath &&
            typeof handoff.ts === 'number' &&
            Date.now() - handoff.ts <= HANDOFF_MAX_AGE_MS
        );
    }

    let isEnabled = shouldCarryOverFromPreviousChapter();
    let isDisabledForMode = false;
    let savedScrollY = null;
    let rafId = null;
    let activeContainer = null;
    let activeAncestors = [];

    const style = document.createElement('style');
    style.id = 'wc-fit-style';
    style.textContent = `
    html.wc-fit-mode:has(.wc-fit-active-reader),
    body.wc-fit-mode:has(.wc-fit-active-reader) {
      overflow: hidden !important;
      height: 100vh !important;
      height: 100dvh !important;
      width: 100vw !important;
    }

    /* Neutralize ancestor stacking/containing-block traps while active */
    body.wc-fit-mode .wc-fit-ancestor {
      z-index: auto !important;
      transform: none !important;
      filter: none !important;
      backdrop-filter: none !important;
      perspective: none !important;
      clip-path: none !important;
      mask: none !important;
      -webkit-mask: none !important;
      isolation: auto !important;
      contain: none !important;
      content-visibility: visible !important;
      container-type: normal !important;
      will-change: auto !important;
    }

    /* Elevate the reader container itself with an opaque backdrop */
    body.wc-fit-mode .wc-fit-active-reader {
      position: fixed !important;
      inset: 0 !important;
      width: 100vw !important;
      height: 100vh !important;
      height: 100dvh !important;
      max-width: 100vw !important;
      max-height: 100vh !important;
      max-height: 100dvh !important;
      margin: 0 !important;
      padding: 0 !important;
      z-index: 99991 !important;
      display: flex !important;
      flex-direction: row !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 0 !important;
      background: #0b0b0d !important;
      overflow: hidden !important;
    }

    /* Keep wrapped manga images (e.g. <a><img></a> or <div><a><img></a></div>) centered */
    body.wc-fit-mode .wc-fit-active-reader .wc-fit-page-slot {
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      max-width: 100vw !important;
      max-height: 100vh !important;
      max-height: 100dvh !important;
      min-width: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    body.wc-fit-mode .wc-fit-active-reader .wc-fit-page-group {
      display: flex !important;
      flex-direction: row !important;
      align-items: center !important;
      justify-content: center !important;
      max-width: 100vw !important;
      max-height: 100vh !important;
      max-height: 100dvh !important;
      width: 100vw !important;
      min-width: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    /* Hide inline nav when a double-page container includes <nav> */
    body.wc-fit-mode .wc-fit-active-reader.wc-fit-double > nav {
      display: none !important;
    }

    /* Scale only detected manga page image(s) cleanly inside the viewport */
    body.wc-fit-mode .wc-fit-active-reader .wc-fit-page-img {
      max-height: 100vh !important;
      max-height: 100dvh !important;
      max-width: 100vw !important;
      width: auto !important;
      height: auto !important;
      object-fit: contain !important;
      margin: 0 !important;
    }

    /* Double-page mode: fit two pages side-by-side without clipping */
    body.wc-fit-mode .wc-fit-active-reader.wc-fit-double .wc-fit-page-slot,
    body.wc-fit-mode .wc-fit-active-reader.wc-fit-double .wc-fit-page-img {
      max-width: 50vw !important;
    }

    /* Floating toggle button */
    #wc-fit-toggle-btn {
      position: fixed;
      bottom: calc(16px + env(safe-area-inset-bottom, 0px));
      right: calc(16px + env(safe-area-inset-right, 0px));
      z-index: 999999;
      padding: 8px 14px;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 13px;
      font-weight: 600;
      color: #f4f4f5;
      background: rgba(24, 24, 27, 0.85);
      border: 1px solid rgba(255, 255, 255, 0.2);
      border-radius: 999px;
      backdrop-filter: blur(6px);
      cursor: pointer;
      transition: background 0.15s ease, transform 0.1s ease, opacity 0.2s ease;
      opacity: 0.7;
    }

    #wc-fit-toggle-btn:hover {
      opacity: 1;
      background: rgba(39, 39, 42, 0.95);
      transform: translateY(-1px);
    }

    #wc-fit-toggle-btn.active {
      background: rgba(34, 197, 94, 0.9);
      color: #052e16;
      border-color: rgba(74, 222, 128, 0.9);
      opacity: 0.85;
    }

    #wc-fit-toggle-btn[data-state="waiting"] {
      background: rgba(245, 158, 11, 0.9);
      color: #451a03;
      border-color: rgba(251, 191, 36, 0.9);
      opacity: 0.9;
    }

    #wc-fit-toggle-btn[hidden],
    #wc-fit-toggle-btn[data-state="long-strip"] {
      display: none !important;
    }
  `;
    (document.head || document.documentElement).appendChild(style);

    const btn = document.createElement('button');
    btn.id = 'wc-fit-toggle-btn';
    btn.type = 'button';
    document.body.appendChild(btn);

    function isHiddenByAncestor(img) {
        let el = img.parentElement;
        while (el && el !== document.documentElement) {
            const cs = window.getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') {
                return true;
            }
            el = el.parentElement;
        }
        return false;
    }

    function getQualifyingInfo(img) {
        if (!img || img.closest('#wc-fit-toggle-btn')) return null;

        const computed = window.getComputedStyle(img);
        if (computed.display === 'none' || computed.visibility === 'hidden' || computed.opacity === '0') {
            return null;
        }

        const rect = img.getBoundingClientRect();
        if (rect.width < MIN_RENDERED_SIDE || rect.height < MIN_RENDERED_SIDE) return null;

        const natArea = img.naturalWidth * img.naturalHeight;
        const renArea = rect.width * rect.height;
        const area = natArea > 0 ? natArea : renArea;
        if (area < MIN_PAGE_AREA) return null;

        if (isHiddenByAncestor(img)) return null;

        return { img, area, width: rect.width };
    }

    function collectCandidateImages() {
        for (const selector of IMAGE_SCOPES) {
            const imgs = Array.from(document.querySelectorAll(selector));
            const matches = [];
            for (const img of imgs) {
                const info = getQualifyingInfo(img);
                if (info) matches.push(info);
            }
            if (matches.length > 0) return matches;
        }
        return [];
    }

    function isSafeContainer(el) {
        if (!el || el === document.body || el === document.documentElement) return false;
        if (el.tagName === 'MAIN') return false;
        return !el.querySelector(DISALLOWED_DESCENDANTS);
    }

    function findLowestCommonAncestor(a, b) {
        const ancestors = new Set();
        let el = a.parentElement;
        while (el && el !== document.body && el !== document.documentElement) {
            ancestors.add(el);
            el = el.parentElement;
        }
        el = b.parentElement;
        while (el && el !== document.body && el !== document.documentElement) {
            if (ancestors.has(el)) return el;
            el = el.parentElement;
        }
        return null;
    }

    function findBestContainer(bestImg) {
        const section = bestImg.closest('section');
        if (section && isSafeContainer(section)) {
            return section;
        }

        // Walk upward to the highest safe ancestor without dragging in page chrome
        let chosen = bestImg.parentElement;
        if (!chosen || !isSafeContainer(chosen)) {
            return chosen && chosen !== document.body && chosen !== document.documentElement
                ? chosen
                : null;
        }

        while (chosen.parentElement && isSafeContainer(chosen.parentElement)) {
            chosen = chosen.parentElement;
        }
        return chosen;
    }

    function findReaderState() {
        const candidates = collectCandidateImages();
        if (!candidates.length) {
            return { status: 'waiting', container: null, pageImages: [] };
        }

        candidates.sort((a, b) => b.area - a.area);
        const best = candidates[0];
        const bestImg = best.img;
        const allPageImgs = candidates.map((c) => c.img);
        let container = findBestContainer(bestImg);

        if (!container) {
            return { status: 'waiting', container: null, pageImages: [] };
        }

        // Only treat out-of-container images as additional pages when they are
        // comparable in size to the primary page (avoids small promos/covers triggering long-strip).
        const pageLikeScopeCandidates = candidates.filter((c) =>
            !c.img.closest(CHROME_ANCESTORS) &&
            c.area >= best.area * MIN_STRIP_AREA_RATIO &&
            c.width >= best.width * MIN_STRIP_WIDTH_RATIO,
        );
        if (pageLikeScopeCandidates.length > MAX_PAGED_IMAGES) {
            return { status: 'long-strip', container: null, pageImages: [] };
        }

        let pageImages = allPageImgs.filter((img) => container.contains(img));

        // Double-page fallback when a shared reader container also holds <nav>
        if (pageImages.length === 1 && pageLikeScopeCandidates.length === 2) {
            const other = pageLikeScopeCandidates.find((c) => c.img !== pageImages[0])?.img;
            if (other) {
                const lca = findLowestCommonAncestor(pageImages[0], other);
                if (
                    lca &&
                    lca !== document.body &&
                    lca !== document.documentElement &&
                    lca.tagName !== 'MAIN' &&
                    !lca.querySelector(DISALLOWED_LCA_DESCENDANTS)
                ) {
                    container = lca;
                    pageImages = allPageImgs.filter((img) => container.contains(img));
                }
            }
        }

        if (pageImages.length > MAX_PAGED_IMAGES) {
            return { status: 'long-strip', container: null, pageImages: [] };
        }

        return { status: 'active', container, pageImages };
    }

    function markAncestors(container) {
        let el = container.parentElement;
        while (el && el !== document.body && el !== document.documentElement) {
            const style = window.getComputedStyle(el);
            const createsTrap =
                style.zIndex !== 'auto' ||
                style.transform !== 'none' ||
                style.filter !== 'none' ||
                (style.backdropFilter && style.backdropFilter !== 'none') ||
                style.perspective !== 'none' ||
                (style.clipPath && style.clipPath !== 'none') ||
                (style.maskImage && style.maskImage !== 'none') ||
                (style.webkitMaskImage && style.webkitMaskImage !== 'none') ||
                style.isolation === 'isolate' ||
                style.contain !== 'none' ||
                (style.contentVisibility && style.contentVisibility !== 'visible') ||
                (style.containerType && style.containerType !== 'normal') ||
                /transform|filter|perspective|opacity|clip-path|backdrop-filter/.test(style.willChange);

            if (createsTrap) {
                el.classList.add('wc-fit-ancestor');
                activeAncestors.push(el);
            }
            el = el.parentElement;
        }
    }

    function updateButton(state) {
        if (state === 'long-strip') {
            btn.hidden = true;
            btn.disabled = true;
            btn.setAttribute('aria-hidden', 'true');
            btn.setAttribute('aria-disabled', 'true');
            btn.setAttribute('aria-pressed', 'false');
            btn.classList.remove('active');
            btn.dataset.state = 'long-strip';
            return;
        }

        btn.hidden = false;
        btn.disabled = false;
        btn.removeAttribute('aria-hidden');
        btn.removeAttribute('aria-disabled');
        btn.setAttribute('aria-pressed', String(isEnabled));
        btn.classList.toggle('active', isEnabled && state === 'active');

        if (!isEnabled) {
            btn.dataset.state = 'off';
            btn.textContent = 'Fit Viewport: OFF (F)';
        } else if (state === 'active') {
            btn.dataset.state = 'active';
            btn.textContent = 'Fit Viewport: ON (F)';
        } else {
            btn.dataset.state = 'waiting';
            btn.textContent = 'Fit Viewport: Waiting… (F)';
        }
    }

    let observer = null;

    function runWithoutObserver(fn) {
        if (observer) observer.disconnect();
        try {
            return fn();
        } finally {
            if (observer) observer.observe(document.body, OBSERVER_OPTIONS);
        }
    }

    function markReader() {
        const wasActive = Boolean(activeContainer);
        const wasDisabledForMode = isDisabledForMode;

        runWithoutObserver(() => {
            // Temporarily clear our overrides so getComputedStyle reflects the site's true visibility
            // (e.g. when the reader switches pages by hiding the active container via class/style).
            const prevContainer = activeContainer;
            const prevAncestors = activeAncestors;
            const prevMarked = Array.from(
                document.querySelectorAll('.wc-fit-page-img, .wc-fit-page-slot, .wc-fit-page-group'),
            );

            if (prevContainer) {
                prevContainer.classList.remove('wc-fit-active-reader', 'wc-fit-double');
            }
            for (const el of prevAncestors) {
                el.classList.remove('wc-fit-ancestor');
            }
            for (const el of prevMarked) {
                el.classList.remove('wc-fit-page-img', 'wc-fit-page-slot', 'wc-fit-page-group');
            }

            const { status, container, pageImages } = findReaderState();
            if (status === 'long-strip') {
                isDisabledForMode = true;
                activeContainer = null;
                activeAncestors = [];
                document.documentElement.classList.remove('wc-fit-mode');
                document.body.classList.remove('wc-fit-mode');
                writeHandoff(null);
                updateButton('long-strip');
                return;
            }

            isDisabledForMode = false;
            document.documentElement.classList.toggle('wc-fit-mode', isEnabled);
            document.body.classList.toggle('wc-fit-mode', isEnabled);

            if (!isEnabled || status !== 'active' || !container) {
                activeContainer = null;
                activeAncestors = [];
                updateButton(!isEnabled ? 'off' : status);
                return;
            }

            activeContainer = container;
            activeAncestors = [];
            container.classList.add('wc-fit-active-reader');
            markAncestors(container);

            const isDouble = pageImages.length >= 2;
            container.classList.toggle('wc-fit-double', isDouble);
            const wrapperCounts = new Map();
            for (const img of pageImages) {
                img.classList.add('wc-fit-page-img');
                let ancestor = img.parentElement;
                while (ancestor && ancestor !== container) {
                    wrapperCounts.set(ancestor, (wrapperCounts.get(ancestor) || 0) + 1);
                    ancestor = ancestor.parentElement;
                }
            }
            for (const [wrapper, count] of wrapperCounts.entries()) {
                wrapper.classList.add(count > 1 ? 'wc-fit-page-group' : 'wc-fit-page-slot');
            }

            updateButton('active');
        });

        if (wasDisabledForMode && !isDisabledForMode) {
            syncChapterHandoff({ preservePendingTarget: true });
        }
        if (!isDisabledForMode && isEnabled && activeContainer && !wasActive) {
            window.scrollTo(0, 0);
        }
    }

    function scheduleMarkReader() {
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
            rafId = null;
            markReader();
        });
    }

    function applyState({ restoreScroll = false } = {}) {
        markReader();
        syncChapterHandoff({ preservePendingTarget: true });

        if (!isDisabledForMode && isEnabled && activeContainer) {
            window.scrollTo(0, 0);
        } else if (restoreScroll && savedScrollY !== null) {
            const targetY = savedScrollY;
            savedScrollY = null;
            window.scrollTo(0, targetY);
        }
    }

    function setEnabled(nextState) {
        if (isDisabledForMode || nextState === isEnabled) return;
        if (nextState) {
            savedScrollY = window.scrollY;
        }
        isEnabled = nextState;
        applyState({ restoreScroll: !isEnabled });
    }

    function toggleFit() {
        if (isDisabledForMode) return;
        setEnabled(!isEnabled);
    }

    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isDisabledForMode) return;
        toggleFit();
    });

    window.addEventListener('keydown', (e) => {
        if (e.repeat || e.isComposing || isDisabledForMode) return;

        const target = e.target;
        if (target instanceof Element) {
            const tag = target.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
                return;
            }
        }

        if (e.key === 'Escape' && isEnabled) {
            e.preventDefault();
            setEnabled(false);
            return;
        }

        if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault();
            toggleFit();
        }
    });

    // Catch images finishing load (load doesn't bubble, so use capture phase)
    document.addEventListener('load', (e) => {
        if (e.target instanceof HTMLImageElement) {
            scheduleMarkReader();
        }
    }, true);

    // Catch HTMX page swaps and class/style/hidden/src/srcset page flips
    observer = new MutationObserver((mutations) => {
        const hasExternalMutation = mutations.some((m) => m.target !== btn && !btn.contains(m.target));
        if (!hasExternalMutation) return;

        scheduleMarkReader();
    });
    observer.observe(document.body, OBSERVER_OPTIONS);

    function recordNavigationTarget(urlString, { clearOnOther = true } = {}) {
        if (!isEnabled || isDisabledForMode) return;
        let target;
        try {
            target = new URL(urlString, location.href);
        } catch {
            return;
        }
        const currentPath = normalizePath(location.pathname);
        const targetPath = normalizePath(target.pathname);
        if (target.origin === location.origin && targetPath === currentPath) {
            return;
        }
        if (target.origin === location.origin && CHAPTER_PATH_RE.test(targetPath)) {
            writeHandoff({ from: currentPath, to: targetPath, ts: Date.now() });
        } else if (clearOnOther) {
            writeHandoff(null);
        }
    }

    // Navigation API: catches button/keyboard/JS location changes, form submits, and reloads
    if (window.navigation && typeof window.navigation.addEventListener === 'function') {
        window.navigation.addEventListener('navigate', (e) => {
            if (!isEnabled || isDisabledForMode || e.hashChange || e.downloadRequest !== null) return;
            if (e.navigationType === 'reload' || e.navigationType === 'traverse') {
                writeHandoff(null);
                return;
            }
            if (e.destination?.url) {
                recordNavigationTarget(e.destination.url);
            }
        });
    }

    // Fallback for browsers without Navigation API: record target on chapter link clicks
    document.addEventListener('click', (e) => {
        if (!isEnabled || isDisabledForMode || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
            return;
        }
        const link = e.target instanceof Element ? e.target.closest('a[href]') : null;
        if (!link || link.target === '_blank') return;
        recordNavigationTarget(link.href);
    }, true);

    // Record HTMX requests targeting another chapter without clearing on background XHRs
    document.addEventListener('htmx:configRequest', (e) => {
        const path = e.detail?.path;
        if (isEnabled && !isDisabledForMode && typeof path === 'string') {
            recordNavigationTarget(path, { clearOnOther: false });
        }
    });

    document.addEventListener('htmx:afterSettle', () => {
        syncChapterHandoff({ preservePendingTarget: true });
        scheduleMarkReader();
    });
    window.addEventListener('load', scheduleMarkReader);

    applyState();
})();
