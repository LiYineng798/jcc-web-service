(() => {
  'use strict';

  const template = document.getElementById('starlightStickers')?.content;
  if (!template) return;
  const heading = document.querySelector('body[data-home-library] .hero-grid > h1');
  const toggle = document.getElementById('imageModeToggle');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const events = new AbortController();
  const options = { signal: events.signal };
  const textOnly = () => toggle?.getAttribute('aria-pressed') === 'false';
  const still = () => reduced.matches || navigator.connection?.saveData;
  const compact = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
  let cast, visitor, playing, dismiss, modeObserver, visibility;
  const reading = 'input:focus, textarea:focus, select:focus, [contenteditable="true"]:focus';
  const menu = '.returning-info-menu';
  const overlays = 'dialog[open], .modal-backdrop, [aria-haspopup][aria-expanded="true"]';
  const busy = () => document.querySelector(`${reading}, ${overlays}, ${menu}:is(:hover, :focus-within)`);
  let idleTimer, previous, ink, inView = false, idleLevel = 0;
  let sampleAfter = 0, simplify = false, smoothRuns = 0;

  function stop() {
    if (!playing) return;
    const { target, image, timer } = playing;
    clearTimeout(timer);
    image.onload = image.onerror = null;
    image.remove();
    target.classList.remove('is-performing', 'is-lightweight');
    target.querySelector('.starlight-flecks')?.remove();
    playing = null;
  }

  // Only the visible homepage can schedule an idle gesture. Interactions take priority.
  function scheduleIdle() {
    clearTimeout(idleTimer);
    if (!cast || !inView || compact || still() || document.hidden) return;
    const delay = (11000 + Math.random() * 8000) * (2 ** idleLevel);
    idleTimer = setTimeout(() => {
      if (!playing && !visitor && !busy() && !cast.matches(':hover, :focus-within')) {
        const visible = [...cast.querySelectorAll('button')].filter(button => button.offsetWidth);
        const choices = visible.filter(button => button !== previous);
        const next = choices[Math.floor(Math.random() * choices.length)] || visible[0];
        if (next) {
          previous = next;
          // Space gestures farther apart while someone stays on the same page.
          idleLevel = Math.min(3, idleLevel + 1);
          play(next);
          return;
        }
      }
      scheduleIdle();
    }, delay);
  }

  // Eight frames per sample, only during playback. A temporary slowdown
  // shouldn't disable effects for the rest of the visit.
  function samplePlayback(image) {
    if (performance.now() < sampleAfter) return;
    let last, frames = 0, slow = 0;
    requestAnimationFrame(function measure(now) {
      if (playing?.image !== image || document.hidden) return;
      if (last !== undefined && now - last > 40) slow++;
      last = now;
      if (++frames < 8) return requestAnimationFrame(measure);
      if (slow >= 5) simplify = true;
      smoothRuns = simplify && slow <= 1 ? smoothRuns + 1 : 0;
      if (smoothRuns >= 2) simplify = false;
      sampleAfter = now + (simplify ? 15000 : 45000);
    });
  }

  // Finite WebPs can reopen on their last cached frame. Mount a looping clip for
  // one pass (31 frames at 30 fps) and keep the paper sticker until it loads.
  function play(target) {
    if (still() || document.hidden || playing?.target === target) return;
    stop();
    scheduleIdle();
    const actor = target.querySelector('.starlight-actor');
    const image = new Image();
    playing = { target, image, timer: setTimeout(stop, 3500) };
    image.alt = '';
    image.className = 'starlight-motion';
    image.onload = () => {
      if (!target.isConnected || document.hidden) return stop();
      clearTimeout(playing.timer);
      actor.append(image);
      target.classList.toggle('is-lightweight', simplify);
      target.classList.add('is-performing');
      samplePlayback(image);
      const flecks = document.createElement('span');
      flecks.className = 'starlight-flecks';
      flecks.setAttribute('aria-hidden', 'true');
      const count = compact || simplify ? 2 : 4;
      for (let i = 0; i < count; i++) flecks.append(document.createElement('i'));
      target.append(flecks);
      playing.timer = setTimeout(stop, 1020);
    };
    image.onerror = stop;
    image.src = actor.querySelector('img').dataset.motion;
  }

  // Keep the feedback on the page through a card rerender, but not a fling.
  let scrollStart, scrollAt, source;
  function onScroll() {
    const now = performance.now();
    if (Math.abs(scrollY - scrollStart) > 64) clearVisitor();
    else if (now - scrollAt > 120) {
      scrollAt = now;
      scrollStart = scrollY;
    }
  }

  function clearVisitor() {
    window.removeEventListener('scroll', onScroll);
    clearTimeout(dismiss);
    if (playing?.target === visitor) stop();
    visitor?.remove();
    visitor = source = null;
  }

  function reset() {
    clearTimeout(idleTimer);
    stop();
    clearVisitor();
  }

  function buttonRect(control) {
    if (!control?.isConnected || document.hidden || textOnly() || busy()) return;
    const rect = control.getBoundingClientRect();
    if (rect.width && rect.bottom > 0 && rect.top < innerHeight) return rect;
  }

  function bookmark(control, rect) {
    const icon = control.querySelector('[data-slot="icon"], svg')?.getBoundingClientRect();
    const box = icon?.width ? icon : rect;
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }

  function showVisitor(node, x, y, duration) {
    reset();
    idleLevel = 0;
    visitor = node;
    visitor.setAttribute('aria-hidden', 'true');
    visitor.style.left = (x + scrollX) + 'px';
    visitor.style.top = (y + scrollY) + 'px';
    document.body.append(visitor);
    dismiss = setTimeout(clearVisitor, duration);
    scrollStart = scrollY;
    scrollAt = performance.now();
    window.addEventListener('scroll', onScroll, { passive: true, signal: events.signal });
  }

  function unfavorite(control) {
    const rect = buttonRect(control);
    if (!rect) return;
    clearVisitor();
    if (still()) return;
    const { x, y } = bookmark(control, rect);
    const glint = document.createElement('span');
    glint.className = 'starlight-return';
    showVisitor(glint, x, y, 360);
    scheduleIdle();
  }

  function react(control, action) {
    const rect = buttonRect(control);
    if (!rect) return;
    // A second successful copy should not restart a gesture in progress.
    if (source === control && visitor?.dataset.reaction === action) return;
    const actor = template.querySelector('[data-reaction="' + action + '"] .starlight-actor');
    if (!actor) return;
    const spot = window.jccSeasonal.findSpot(control, rect, action, { sticker: true });
    if (!spot) return;
    const node = document.createElement('span');
    node.className = 'starlight-visitor';
    node.dataset.reaction = action;
    node.style.width = spot.size + 'px';
    if (action === 'favorite') {
      const goal = bookmark(control, rect);
      node.style.setProperty('--goal-x', (goal.x - spot.x) + 'px');
      node.style.setProperty('--goal-y', (goal.y - spot.y) + 'px');
    }
    node.append(actor.cloneNode(true));
    // Detail pages have no header, so install the shared outline on demand.
    if (!cast && !ink) {
      ink = template.querySelector('.starlight-ink').cloneNode(true);
      document.body.append(ink);
    }
    showVisitor(node, spot.x, spot.y, 1800);
    source = control;
    play(node);
  }

  function removeCast() {
    visibility?.disconnect();
    inView = false;
    previous = null;
    ink?.remove();
    ink = null;
    cast?.remove();
    cast = null;
    document.body.style.removeProperty('--starlight-search');
    document.body.style.removeProperty('--starlight-favorites');
  }

  function syncCast() {
    reset();
    if (!heading) return;
    if (textOnly()) return removeCast();
    if (!cast) {
      cast = template.firstElementChild.cloneNode(true);
      for (const button of cast.querySelectorAll('button')) {
        const interact = () => {
          if (busy()) return;
          idleLevel = 0;
          play(button);
        };
        button.addEventListener('pointerenter', e => {
          if (e.pointerType === 'mouse') interact();
        });
        button.addEventListener('click', interact);
      }
      for (const reason of ['search', 'favorites']) {
        document.body.style.setProperty('--starlight-' + reason, 'url("' + cast.dataset[reason] + '")');
      }
      heading.after(cast);
      if (window.IntersectionObserver) {
        visibility = new IntersectionObserver(([entry]) => {
          inView = entry.isIntersecting;
          if (!inView && playing?.target !== visitor) stop();
          scheduleIdle();
        });
        // The strip itself has zero height to preserve the original layout.
        visibility.observe(cast.querySelector('[data-reaction="copy"]'));
      }
    }
    for (const button of cast.querySelectorAll('button')) button.disabled = !!still();
    scheduleIdle();
  }

  // Watch the actual menu toggles and modal root, not the changing card grid.
  function hush() {
    if (playing || visitor) reset();
    scheduleIdle();
  }

  const overlayObserver = new MutationObserver(() => {
    if (document.querySelector(overlays)) hush();
  });
  for (const item of document.querySelectorAll('[aria-haspopup][aria-expanded], dialog')) {
    overlayObserver.observe(item, { attributeFilter: ['aria-expanded', 'open'] });
  }
  const prompts = document.getElementById('authPromptRoot');
  if (prompts) overlayObserver.observe(prompts, { childList: true });
  for (const item of document.querySelectorAll(menu)) {
    item.addEventListener('pointerenter', hush, options);
    item.addEventListener('pointerleave', scheduleIdle, options);
  }
  document.addEventListener('focusin', event => {
    if (event.target.matches(reading) || event.target.closest(menu)) hush();
  }, options);

  // Defer until the homepage has restored its image preference.
  if (heading) {
    if (toggle) {
      modeObserver = new MutationObserver(syncCast);
      modeObserver.observe(toggle, { attributeFilter: ['aria-pressed'] });
    }
    if (document.currentScript.defer) document.addEventListener('DOMContentLoaded', syncCast, options);
    else syncCast();
  }
  reduced.addEventListener('change', syncCast, options);
  document.addEventListener('visibilitychange', () => document.hidden ? reset() : scheduleIdle(), options);
  window.addEventListener('pagehide', reset, options);
  window.addEventListener('pageshow', scheduleIdle, options);
  window.addEventListener('resize', clearVisitor, options);
  // A previous card's transient feedback must not follow a library or tab change.
  window.addEventListener('jcc:home-library', clearVisitor, options);
  document.addEventListener('click', event => {
    if (visitor && event.target.closest('[role="tab"], .pagination, .deck-pagination')) clearVisitor();
  }, { ...options, capture: true });

  window.jccSeasonal.install({
    react,
    unfavorite,
    destroy() {
      events.abort();
      modeObserver?.disconnect();
      overlayObserver.disconnect();
      reset();
      removeCast();
    },
  });
})();
