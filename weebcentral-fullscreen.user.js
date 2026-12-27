// ==UserScript==
// @name         Weeb Central - Paged Reader Fullscreen/Fit to Viewport
// @namespace    https://weebcentral.com/
// @version      1
// @description  Locks the active manga page to fullscreen/fits it to the browser viewport. Useful if you prefer reading in paged modes and want the manga pages to fit perfectly instead of having to scroll to fit, press F to toggle to get the normal view.
// @match        https://weebcentral.com/chapters/*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    const STORAGE_KEY = 'wc_fit_viewport_enabled';
    let isEnabled = localStorage.getItem(STORAGE_KEY) === 'true';

    const style = document.createElement('style');
    style.textContent = `
    html.wc-fit-mode:has(.wc-fit-active-reader),
    body.wc-fit-mode:has(.wc-fit-active-reader) {
      overflow: hidden !important;
      height: 100vh !important;
      width: 100vw !important;
    }

    /* Fullscreen dark backdrop — only visible once the reader container is actually found */
    #wc-fit-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: #0b0b0d;
      z-index: 99990;
    }

    body.wc-fit-mode:has(.wc-fit-active-reader) #wc-fit-backdrop {
      display: block;
    }

    /* Elevate ONLY the section holding the manga page image(s) */
    body.wc-fit-mode .wc-fit-active-reader {
      position: fixed !important;
      inset: 0 !important;
      width: 100vw !important;
      height: 100vh !important;
      max-width: 100vw !important;
      max-height: 100vh !important;
      margin: 0 !important;
      padding: 0 !important;
      z-index: 99991 !important;
      display: flex !important;
      flex-direction: row !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 0 !important;
      background: transparent !important;
      overflow: hidden !important;
    }

    /* Scale the manga image(s) cleanly inside the viewport */
    body.wc-fit-mode .wc-fit-active-reader img {
      max-height: 100vh !important;
      max-width: 100vw !important;
      width: auto !important;
      height: auto !important;
      object-fit: contain !important;
      margin: 0 !important;
    }

    /* Double-page mode: fit two pages side-by-side without clipping */
    body.wc-fit-mode .wc-fit-active-reader:has(img:nth-of-type(2)) img {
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
  `;
    document.head.appendChild(style);

    const backdrop = document.createElement('div');
    backdrop.id = 'wc-fit-backdrop';
    document.body.appendChild(backdrop);

    const btn = document.createElement('button');
    btn.id = 'wc-fit-toggle-btn';
    document.body.appendChild(btn);

    function findReaderContainer() {
        const images = Array.from(document.querySelectorAll('main img'));
        if (!images.length) return null;

        let bestImg = null;
        let bestArea = 0;

        for (const img of images) {
            const rect = img.getBoundingClientRect();
            const area = Math.max(rect.width, img.naturalWidth) * Math.max(rect.height, img.naturalHeight);
            if (area > bestArea) {
                bestArea = area;
                bestImg = img;
            }
        }

        // Only lock onto an image once it actually has meaningful dimensions
        if (!bestImg || bestArea < 40000) return null;
        return bestImg.closest('section') || bestImg.parentElement;
    }

    function markReader() {
        const current = document.querySelector('.wc-fit-active-reader');
        if (!isEnabled) {
            if (current) current.classList.remove('wc-fit-active-reader');
            return;
        }

        const container = findReaderContainer();
        if (container && container !== current) {
            if (current) current.classList.remove('wc-fit-active-reader');
            container.classList.add('wc-fit-active-reader');
        }
    }

    function applyState() {
        document.documentElement.classList.toggle('wc-fit-mode', isEnabled);
        document.body.classList.toggle('wc-fit-mode', isEnabled);
        btn.classList.toggle('active', isEnabled);
        btn.textContent = isEnabled ? 'Fit Viewport: ON (F)' : 'Fit Viewport: OFF (F)';
        markReader();
        if (isEnabled) window.scrollTo(0, 0);
    }

    function toggleFit() {
        isEnabled = !isEnabled;
        localStorage.setItem(STORAGE_KEY, String(isEnabled));
        applyState();
    }

    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFit();
    });

    window.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            toggleFit();
        }
    });

    // Catch images finishing load (load doesn't bubble, so use capture phase)
    document.addEventListener('load', (e) => {
        if (isEnabled && e.target.tagName === 'IMG') {
            markReader();
        }
    }, true);

    // Catch HTMX page swaps and DOM changes
    const observer = new MutationObserver(() => {
        if (isEnabled) markReader();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    document.addEventListener('htmx:afterSettle', () => {
        if (isEnabled) markReader();
    });

    window.addEventListener('load', () => {
        if (isEnabled) markReader();
    });

    applyState();
})();
