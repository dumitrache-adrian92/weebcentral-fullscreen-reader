// ==UserScript==
// @name         Weeb Central - Paged Reader Fullscreen/Fit to Viewport
// @namespace    https://weebcentral.com/
// @version      1.1.0
// @description  Locks the active manga page to fullscreen/fits it to the browser viewport. Useful if you prefer reading in paged modes and want the manga pages to fit perfectly instead of having to scroll to fit. Press F to toggle, or Escape to exit.
// @license      MIT
// @match        https://weebcentral.com/chapters/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    const STORAGE_KEY = 'wc_fit_viewport_enabled';
    const MIN_PAGE_AREA = 40000;
    const MIN_RENDERED_SIDE = 60;
    const MAX_PAGED_IMAGES = 2;
    const IMAGE_SCOPES = ['main img', '[role="main"] img', 'article img', 'img'];
    const DISALLOWED_DESCENDANTS = 'header, nav, footer, form, textarea, [id*="comment" i], [class*="comment" i]';
    const CHROME_ANCESTORS = 'header, nav, footer, aside, form, [id*="comment" i], [class*="comment" i]';

    function readEnabled() {
        try {
            return localStorage.getItem(STORAGE_KEY) === 'true';
        } catch {
            return false;
        }
    }

    function writeEnabled(value) {
        try {
            localStorage.setItem(STORAGE_KEY, String(value));
        } catch {
            // Storage may be blocked by privacy settings or extensions.
        }
    }

    let isEnabled = readEnabled();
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
      perspective: none !important;
      isolation: auto !important;
      contain: none !important;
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

    /* Keep wrapped manga images (e.g. <a><img></a> or <div><img></div>) centered */
    body.wc-fit-mode .wc-fit-active-reader > .wc-fit-page-slot {
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      max-width: 100vw !important;
      max-height: 100vh !important;
      max-height: 100dvh !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    body.wc-fit-mode .wc-fit-active-reader > .wc-fit-page-group {
      display: flex !important;
      flex-direction: row !important;
      align-items: center !important;
      justify-content: center !important;
      max-width: 100vw !important;
      max-height: 100vh !important;
      max-height: 100dvh !important;
      width: 100vw !important;
      margin: 0 !important;
      padding: 0 !important;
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
    body.wc-fit-mode .wc-fit-active-reader.wc-fit-double > .wc-fit-page-slot,
    body.wc-fit-mode .wc-fit-active-reader.wc-fit-double .wc-fit-page-img {
      max-width: 50vw !important;
    }

    /* Floating toggle button */
    #wc-fit-toggle-btn {
      position: fixed;
      bottom: 16px;
      right: 16px;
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

    #wc-fit-toggle-btn:disabled,
    #wc-fit-toggle-btn[data-state="long-strip"] {
      background: rgba(63, 63, 70, 0.85);
      color: #d4d4d8;
      border-color: rgba(161, 161, 170, 0.45);
      opacity: 0.65;
      cursor: not-allowed;
    }

    #wc-fit-toggle-btn:disabled:hover,
    #wc-fit-toggle-btn[data-state="long-strip"]:hover {
      opacity: 0.75;
      background: rgba(63, 63, 70, 0.85);
      transform: none;
    }
  `;
    (document.head || document.documentElement).appendChild(style);

    const btn = document.createElement('button');
    btn.id = 'wc-fit-toggle-btn';
    btn.type = 'button';
    document.body.appendChild(btn);

    function getQualifyingInfo(img) {
        if (!img || img.closest('#wc-fit-toggle-btn')) return null;

        const computed = window.getComputedStyle(img);
        if (computed.display === 'none' || computed.visibility === 'hidden') return null;

        const rect = img.getBoundingClientRect();
        if (rect.width < MIN_RENDERED_SIDE || rect.height < MIN_RENDERED_SIDE) return null;

        const natArea = img.naturalWidth * img.naturalHeight;
        const renArea = rect.width * rect.height;
        const area = natArea > 0 ? natArea : renArea;
        if (area < MIN_PAGE_AREA) return null;

        return { img, area };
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

    function findBestContainer(bestImg, allPageImgs) {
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

        let current = chosen;
        while (current.parentElement && isSafeContainer(current.parentElement)) {
            const parent = current.parentElement;
            const currentCount = allPageImgs.filter((img) => current.contains(img)).length;
            const parentCount = allPageImgs.filter((img) => parent.contains(img)).length;
            current = parent;
            if (parentCount >= currentCount) {
                chosen = parent;
            }
        }
        return chosen;
    }

    function findReaderState() {
        const candidates = collectCandidateImages();
        if (!candidates.length) {
            return { status: 'waiting', container: null, pageImages: [] };
        }

        candidates.sort((a, b) => b.area - a.area);
        const bestImg = candidates[0].img;
        const allPageImgs = candidates.map((c) => c.img);
        const container = findBestContainer(bestImg, allPageImgs);

        if (!container) {
            return { status: 'waiting', container: null, pageImages: [] };
        }

        const pageImages = allPageImgs.filter((img) => container.contains(img));
        const readerScopeImages = allPageImgs.filter((img) => !img.closest(CHROME_ANCESTORS));
        if (pageImages.length > MAX_PAGED_IMAGES || readerScopeImages.length > MAX_PAGED_IMAGES) {
            return { status: 'long-strip', container: null, pageImages: [] };
        }

        return { status: 'active', container, pageImages };
    }

    function clearMarkedElements() {
        for (const el of activeAncestors) {
            el.classList.remove('wc-fit-ancestor');
        }
        activeAncestors = [];

        const prevMarked = document.querySelectorAll('.wc-fit-page-img, .wc-fit-page-slot, .wc-fit-page-group');
        for (const el of prevMarked) {
            el.classList.remove('wc-fit-page-img', 'wc-fit-page-slot', 'wc-fit-page-group');
        }

        if (activeContainer) {
            activeContainer.classList.remove('wc-fit-active-reader', 'wc-fit-double');
            activeContainer = null;
        }
        const strayContainers = document.querySelectorAll('.wc-fit-active-reader, .wc-fit-double');
        for (const el of strayContainers) {
            el.classList.remove('wc-fit-active-reader', 'wc-fit-double');
        }
    }

    function markAncestors(container) {
        let el = container.parentElement;
        while (el && el !== document.body && el !== document.documentElement) {
            const style = window.getComputedStyle(el);
            const createsTrap =
                style.zIndex !== 'auto' ||
                style.transform !== 'none' ||
                style.filter !== 'none' ||
                style.perspective !== 'none' ||
                style.isolation === 'isolate' ||
                style.contain !== 'none' ||
                /transform|filter|perspective|opacity/.test(style.willChange);

            if (createsTrap) {
                el.classList.add('wc-fit-ancestor');
                activeAncestors.push(el);
            }
            el = el.parentElement;
        }
    }

    function updateButton(state) {
        if (state === 'long-strip') {
            btn.disabled = true;
            btn.setAttribute('aria-disabled', 'true');
            btn.setAttribute('aria-pressed', 'false');
            btn.classList.remove('active');
            btn.dataset.state = 'long-strip';
            btn.textContent = 'Fit Viewport: Paged Only';
            btn.title = 'Disabled in webtoon / long-strip scroll mode';
            return;
        }

        btn.disabled = false;
        btn.removeAttribute('aria-disabled');
        btn.removeAttribute('title');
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

    function markReader() {
        const { status, container, pageImages } = findReaderState();
        if (status === 'long-strip') {
            isDisabledForMode = true;
            clearMarkedElements();
            document.documentElement.classList.remove('wc-fit-mode');
            document.body.classList.remove('wc-fit-mode');
            updateButton('long-strip');
            return;
        }

        isDisabledForMode = false;
        document.documentElement.classList.toggle('wc-fit-mode', isEnabled);
        document.body.classList.toggle('wc-fit-mode', isEnabled);

        if (!isEnabled) {
            clearMarkedElements();
            updateButton('off');
            return;
        }

        if (status !== 'active' || !container) {
            clearMarkedElements();
            updateButton(status);
            return;
        }

        const isDouble = pageImages.length >= 2;
        const containerChanged = container !== activeContainer;

        if (containerChanged) {
            clearMarkedElements();
            activeContainer = container;
            container.classList.add('wc-fit-active-reader');
            markAncestors(container);
        } else {
            // Re-sync image and wrapper marks in case HTMX updated elements in place
            const prevMarked = document.querySelectorAll('.wc-fit-page-img, .wc-fit-page-slot, .wc-fit-page-group');
            for (const el of prevMarked) {
                el.classList.remove('wc-fit-page-img', 'wc-fit-page-slot', 'wc-fit-page-group');
            }
        }

        container.classList.toggle('wc-fit-double', isDouble);
        const childCounts = new Map();
        for (const img of pageImages) {
            img.classList.add('wc-fit-page-img');
            let directChild = img;
            while (directChild.parentElement && directChild.parentElement !== container) {
                directChild = directChild.parentElement;
            }
            if (directChild !== img && directChild.parentElement === container) {
                childCounts.set(directChild, (childCounts.get(directChild) || 0) + 1);
            }
        }
        for (const [child, count] of childCounts.entries()) {
            child.classList.add(count > 1 ? 'wc-fit-page-group' : 'wc-fit-page-slot');
        }

        updateButton('active');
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
        writeEnabled(isEnabled);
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
        if (e.repeat || isDisabledForMode) return;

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

    // Catch HTMX page swaps and DOM changes (throttled via requestAnimationFrame)
    const observer = new MutationObserver((mutations) => {
        const hasExternalMutation = mutations.some((m) => m.target !== btn && !btn.contains(m.target));
        if (hasExternalMutation) {
            scheduleMarkReader();
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    document.addEventListener('htmx:afterSettle', scheduleMarkReader);
    window.addEventListener('load', scheduleMarkReader);

    applyState();
})();
