(() => {
  'use strict';
  if (!document.getElementById('christmasSnowman')) return;
  const root = document.documentElement;

  // Change the extrema only at the shared start/end value so loops never jump.
  for (const glow of document.querySelectorAll('.christmas-glow')) {
    const seconds = 7.5 + Math.random() * 6;
    glow.style.setProperty('--cycle', seconds + 's');
    glow.style.setProperty('--phase', -Math.random() * seconds + 's');
    function vary() {
      glow.style.setProperty('--peak', .78 + Math.random() * .22);
      glow.style.setProperty('--low', .14 + Math.random() * .23);
      glow.style.setProperty('--dusk', .2 + Math.random() * .32);
    }
    vary();
    glow.addEventListener('animationiteration', vary);
  }

  // Measure ink once, before inserting the visitor. A wrapped code can leave
  // room beside its last line, which the bounding box of the whole <pre> hides.
  function findSpot(control, rect, action) {
    const card = control.closest('article, .ld-code-card, .deck-detail-grid, .pf-card') || control.parentElement;
    const bounds = card.getBoundingClientRect();
    const blocks = [];
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent.trim()) continue;
      range.selectNodeContents(walker.currentNode);
      blocks.push(...range.getClientRects());
    }
    for (const item of card.querySelectorAll('img, svg, canvas, .user-avatar, .home-card-icon, .deck-energy-bar, .deck-status-line')) {
      blocks.push(...item.getClientRects());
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
    const area = {
      left: Math.max(3, bounds.left - 30),
      right: Math.min(root.clientWidth - 3, bounds.right + 30),
      top: Math.max(2, bounds.top - 5),
      bottom: Math.min(innerHeight - 2, bounds.bottom + 5),
    };
    let best;
    // The clipped stage is the whole swept area, including the moving mittens.
    // Test the exact top edge first, then nearby gaps if a code or portrait
    // blocks it. Transparent social controls have an empty strip above the icon.
    for (const scale of [1, .86, .74, .66, .56]) {
      const hw = (action === 'favorite' ? 34 : 44) * scale;
      const hh = 34 * scale;
      const left = Math.max(area.left + hw, cx - 135);
      const right = Math.min(area.right - hw, cx + 135);
      const top = Math.max(area.top + hh, cy - 96);
      const bottom = Math.min(area.bottom - hh, cy + 96);
      const edge = rect.top - hh;
      const rows = [edge, cy];
      if (rect.width >= 180) rows.push(rect.bottom - hh);
      if (!onButton) rows.push(edge + 7);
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
          const above = (y === edge || (!onButton && y === edge + 7))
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
          const score = distance + (1 - scale) * 90 + Math.min(55, Math.max(0, overlap - 8) * 2.5);
          if (!best || score < best.score) {
            const side = !above && !inset && Math.abs(x - middle) > rect.width / 2 - 5 && Math.abs(y - cy) < 44;
            const from = side ? (x < middle ? 'right' : 'left') : 'bottom';
            best = { x, y, scale, score, from, ledge: !inset && (!above || !onButton) };
          }
        }
      }
      if (best && best.score <= (1 - scale) * 90) break;
    }
    return best;
  }

  // Anchor outside cards: copying, likes and favorites can all replace the card.
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // A page resize can move the original button into a different row.
  function removeVisitor() {
    document.querySelector('.christmas-visitor')?.remove();
  }
  window.addEventListener('resize', removeVisitor);
  function snowman(control, action = 'copy') {
    if (!control?.isConnected || document.hidden) return;
    const rect = control.getBoundingClientRect();
    if (!rect.width || rect.bottom < 0 || rect.top > innerHeight) return;
    const template = document.getElementById('christmasSnowman');
    if (!template) return;
    removeVisitor();
    const spot = findSpot(control, rect, action);
    if (!spot) return;
    const visitor = template.content.firstElementChild.cloneNode(true);
    visitor.dataset.gesture = action;
    visitor.dataset.from = spot.from;
    if (spot.ledge) visitor.classList.add('has-ledge');
    visitor.style.setProperty('--visitor-scale', spot.scale);
    visitor.style.left = (spot.x + scrollX) + 'px';
    visitor.style.top = (spot.y + scrollY) + 'px';
    // Two narrow trails of falling snow leave the face and gesture clear.
    if (!motion.matches) visitor.prepend(flurry());
    document.body.append(visitor);
    setTimeout(() => visitor.remove(), motion.matches ? 1600 : 4100);
  }

  function flurry() {
    const storm = document.createElement('div');
    storm.className = 'christmas-snow';
    storm.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 12; i++) {
      const flake = document.createElement('i');
      const size = i % 3 === 0 ? 11 + Math.random() * 4 : 3 + Math.random() * 2;
      flake.style.width = size + 'px';
      flake.style[i % 2 ? 'left' : 'right'] = 2 + Math.random() * 7 + 'px';
      flake.style.top = Math.random() * 13 + 'px';
      flake.style.setProperty('--drift', (Math.random() - .5) * 15 + 'px');
      flake.style.animationDelay = .96 + i * .11 + Math.random() * .1 + 's';
      flake.style.animationDuration = 1.05 + Math.random() * .33 + 's';
      storm.append(flake);
    }
    return storm;
  }

  function destroy() {
    window.removeEventListener('resize', removeVisitor);
    removeVisitor();
    delete window.jccChristmas;
  }
  window.jccChristmas = { snowman, destroy };
})();
