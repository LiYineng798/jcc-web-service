(() => {
  'use strict';

  const clock = document.currentScript.dataset;
  // Use the server's remaining time, independent of the visitor's timezone.
  const navigation = performance.getEntriesByType('navigation')[0];
  const elapsed = navigation ? performance.now() - navigation.responseStart : 0;
  let due = Date.now() + Number(clock.delay) - elapsed;
  let timer;
  let updating = false;

  let effects;
  window.jccSeasonal = {
    findSpot,
    install(next) { effects = next; },
    unfavorite(control) { effects?.unfavorite?.(control); },
    react(control, action = 'copy') { effects?.react(control, action); },
  };

  // Measure ink once, before inserting the visitor. A wrapped code can leave
  // room beside its last line, which the bounding box of the whole <pre> hides.
  function findSpot(control, rect, action, { sticker = false } = {}) {
    const card = control.closest('article, .ld-code-card, .deck-detail-grid, .pf-card') || control.parentElement;
    const bounds = card.getBoundingClientRect();
    const blocks = [];
    const narrow = sticker && bounds.width < 460;
    const gap = narrow ? 3 : sticker ? 2 : 0;
    function avoid(rects) {
      for (const box of rects) {
        if (box.width) blocks.push(gap ? new DOMRect(box.left - gap, box.top - gap,
          box.width + 2 * gap, box.height + 2 * gap) : box);
      }
    }
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent.trim()) continue;
      range.selectNodeContents(walker.currentNode);
      avoid(range.getClientRects());
    }
    for (const item of card.querySelectorAll('img, svg, canvas, .user-avatar, .home-card-icon, .deck-energy-bar, .deck-status-line')) {
      avoid(item.getClientRects());
    }
    // The success state can replace the card and change the label width.
    const reactions = control.closest('.ld-reactions')?.getBoundingClientRect();
    const onButton = !control.closest('.home-card-social');
    const middle = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const halfLabel = Math.min(rect.width / 2, action === 'copy' ? 55 : 40);
    blocks.push(new DOMRect(middle - halfLabel, cy - 12, halfLabel * 2, 24));

    // Solid buttons are secondary obstacles: use an empty end only if the
    // surrounding space is too tight. Keep clear of the label in either case.
    const buttons = Array.from(card.querySelectorAll('button:not(.home-card-action), .home-card-copy'))
      .filter(button => button !== control).map(button => button.getBoundingClientRect());
    const cx = reactions && bounds.right - reactions.right >= 80 ? reactions.right + 64 : middle;
    const insetX = sticker ? 6 : -30;
    const area = {
      left: Math.max(3, bounds.left + insetX),
      right: Math.min(document.documentElement.clientWidth - 3, bounds.right - insetX),
      top: Math.max(2, bounds.top - 5),
      bottom: Math.min(innerHeight - 2, bounds.bottom + 5),
    };
    let best;
    // The clipped stage is the whole swept area, including the sticker edges.
    // Test the exact top edge first, then nearby gaps if a code or portrait
    // blocks it. Transparent social controls have an empty strip above the icon.
    // Reserve the painted area rather than the transparent animation margins.
    const scales = sticker ? [1, .88, .77, .66, .58, .51, .46, .40] : [1, .86, .74, .66, .56];
    const shrinkCost = sticker ? 115 : 90;
    for (const scale of scales) {
      if (narrow && scale > .77) continue;
      const hh = (sticker ? 38 : 34) * scale;
      const hw = (sticker ? 40 : action === 'favorite' ? 34 : 44) * scale;
      const left = Math.max(area.left + hw, cx - 135);
      const right = Math.min(area.right - hw, cx + 135);
      const top = Math.max(area.top + hh, cy - 96);
      const bottom = Math.min(area.bottom - hh, cy + 96);
      const edge = rect.top - hh;
      const rows = [edge, cy];
      if (rect.width >= 180) rows.push(rect.bottom - hh);
      const raisedEdge = edge + 7;
      if (!onButton) rows.push(raisedEdge);
      for (let y = top; y <= bottom; y += 4) rows.push(y);
      for (const y of rows) {
        if (y < top || y > bottom) continue;
        const inRow = box => box.bottom > y - hh && box.top < y + hh && box.width;
        const ink = blocks.filter(inRow);
        const surfaces = buttons.filter(inRow);
        const xs = [middle, cx, left, right, rect.left - hw, rect.right + hw];
        for (const box of [...ink, ...surfaces]) xs.push(box.left - hw, box.right + hw);
        for (const x of xs) {
          if (x < left || x > right) continue;
          const touches = box => box.right > x - hw + .01 && box.left < x + hw - .01;
          if (ink.some(touches)) continue;
          const above = (y === edge || (!onButton && y === raisedEdge))
            && x >= rect.left + 8 && x <= rect.right - 8;
          const beside = (x === rect.left - hw || x === rect.right + hw) && Math.abs(y - cy) < rect.height / 2;
          const inset = rect.width >= 180 && y === rect.bottom - hh && x - hw >= rect.left && x + hw <= rect.right;
          // A small hat tip can overlap the empty padding of a nearby button.
          // Prefer a smaller figure to covering more of its background.
          let overlap = 0;
          for (const box of surfaces) {
            if (touches(box)) overlap = Math.max(overlap, Math.min(y + hh, box.bottom) - Math.max(y - hh, box.top));
          }
          let distance;
          if (above) distance = Math.abs(x - middle) * .55 + (y === edge ? 0 : 6);
          else if (beside) distance = 67 + Math.abs(y - cy);
          else if (inset) distance = 72 + Math.abs(x - middle) * .25;
          else distance = 85 + Math.hypot(x - cx, y - cy);
          // Keep social feedback in the gap underneath a full-width copy button.
          const cost = sticker && !onButton ? Math.max(0, overlap - 4) * 5
            : Math.min(55, Math.max(0, overlap - 8) * 2.5);
          const score = distance + (1 - scale) * shrinkCost + cost;
          if (!best || score < best.score) {
            const side = !above && !inset && Math.abs(x - middle) > rect.width / 2 - 5 && Math.abs(y - cy) < 44;
            const from = side ? (x < middle ? 'right' : 'left') : 'bottom';
            best = { x, y, scale, size: 2 * hw, score, from, ledge: !inset && (!above || !onButton) };
          }
        }
      }
      if (best && best.score <= (1 - scale) * shrinkCost) break;
    }
    return best;
  }

  function removeDecorations() {
    effects?.destroy();
    effects = null;
    document.querySelectorAll('#starlightStyle, #starlightEffects, #starlightStickers').forEach(node => node.remove());
    const title = document.querySelector('.christmas-title');
    if (title) title.replaceWith(title.querySelector('h1'));
    document.querySelectorAll('.christmas-logo-hat, #christmasStyle, #christmasEffects, #christmasSnowman')
      .forEach(node => node.remove());
  }

  function loadAsset(node) {
    return new Promise((resolve, reject) => {
      node.onload = resolve;
      node.onerror = reject;
      document.head.append(node);
    });
  }

  async function installDecorations(fragment) {
    const style = fragment.querySelector('#christmasStyle, #starlightStyle');
    const source = fragment.querySelector('#christmasEffects, #starlightEffects');
    const template = fragment.querySelector('#christmasSnowman, #starlightStickers');
    if (!style || !source || !template) throw new Error('Missing seasonal assets');
    await loadAsset(style);
    if (Date.now() >= due) return;
    document.head.append(template);
    const heading = document.querySelector('[data-home-library] .hero-grid > h1');
    const header = fragment.querySelector('#christmasHeader')?.content;
    if (heading && header) {
      document.querySelector('.nav-bar .brand-mark').append(header.querySelector('.christmas-logo-hat'));
      const title = header.querySelector('.christmas-title');
      heading.replaceWith(title);
      title.append(heading);
    }
    const script = document.createElement('script');
    script.id = source.id;
    script.src = source.getAttribute('src');
    await loadAsset(script);
  }

  async function check() {
    if (updating) return;
    clearTimeout(timer);
    const remaining = due - Date.now();
    if (remaining > 0) {
      // The off-season exceeds the browser's maximum timeout. This wake-up
      // only checks the clock. No network request until the actual boundary.
      timer = setTimeout(check, Math.min(remaining, 86400000));
      return;
    }
    updating = true;
    removeDecorations();
    try {
      const response = await fetch(clock.url, { cache: 'no-store', redirect: 'error' });
      if (!response.ok) throw new Error('Seasonal assets unavailable');
      const fragment = document.createElement('template');
      fragment.innerHTML = await response.text();
      const delay = Number(fragment.content.querySelector('#seasonalTimer')?.dataset.delay);
      if (!(delay > 0)) throw new Error('Missing schedule');
      due = Date.now() + delay;
      await installDecorations(fragment.content);
    } catch {
      removeDecorations();
      due = Date.now() + 60000;
    } finally {
      updating = false;
      check();
    }
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  window.addEventListener('pageshow', check);
  check();
})();
