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
  const duration = Number(template.firstElementChild.dataset.duration);
  const precise = matchMedia('(hover: hover) and (pointer: fine)');
  let cast, visitor, playing, dismiss, modeObserver, visibility;
  let pointed, hoverTimer, hoverFrame;
  const reading = 'input:focus, textarea:focus, select:focus, [contenteditable="true"]:focus';
  const menu = '.returning-info-menu';
  const overlays = 'dialog[open], .modal-backdrop, [aria-haspopup][aria-expanded="true"]';
  const busy = () => document.querySelector(`${reading}, ${overlays}, ${menu}:is(:hover, :focus-within)`);
  let idleTimer, previous, inView = false, idleLevel = 0;
  let sampleAfter = 0, simplify = false, smoothRuns = 0;

  function stop() {
    if (!playing) return;
    const { target, image, timer } = playing;
    clearTimeout(timer);
    image?.remove();
    target.classList.remove('is-performing', 'is-lightweight', 'is-idle', 'is-peeking');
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
          // An idle nod is CSS only, so reading never downloads an animation.
          next.classList.add('is-idle');
          playing = { target: next, timer: setTimeout(stop, 1080) };
          scheduleIdle();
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

  function accents(target) {
    const flecks = document.createElement('span');
    flecks.className = 'starlight-flecks';
    flecks.setAttribute('aria-hidden', 'true');
    const count = compact || simplify ? 2 : 4;
    for (let i = 0; i < count; i++) flecks.append(document.createElement('i'));
    target.append(flecks);
  }

  // Prepare only the requested clip. Keep the poster visible until the first
  // frame is decoded. Never let an old decode mount over a later interaction.
  function prepare(target) {
    const poster = target.querySelector('img');
    const hd = !compact && !simplify && !/2g/.test(navigator.connection?.effectiveType)
      && poster.offsetWidth * window.devicePixelRatio > Number(poster.dataset.width) * 1.1;
    const image = new Image();
    image.alt = '';
    image.className = 'starlight-motion';
    image.decoding = 'async';
    image.src = hd ? poster.dataset.motionHd : poster.dataset.motion;
    const ready = image.decode().then(() => true, () => false);
    return { target, image, ready };
  }

  async function play(target, peek = false) {
    if (still() || document.hidden) return;
    if (playing?.target === target && playing.image) {
      // A click during a hover adds the gesture without reloading the WebP.
      if (playing.peek && !peek) {
        playing.peek = false;
        if (playing.image.isConnected) {
          target.classList.remove('is-peeking');
          accents(target);
        }
      }
      return;
    }
    stop();
    scheduleIdle();
    const clip = pointed?.prepared?.target === target ? pointed.prepared : prepare(target);
    if (pointed) pointed.prepared = null;
    playing = clip;
    clip.peek = peek;
    // On a slow connection let the still carry short card feedback.
    clip.timer = setTimeout(stop, target === visitor ? 260 : 3000);
    const decoded = await clip.ready;
    if (playing !== clip) return;
    if (!decoded || !target.isConnected || document.hidden || busy()) return stop();
    clearTimeout(clip.timer);
    target.style.setProperty('--pass', duration + 'ms');
    target.classList.toggle('is-peeking', clip.peek);
    target.classList.toggle('is-lightweight', simplify);
    target.querySelector('.starlight-actor').append(clip.image);
    target.classList.add('is-performing');
    if (!clip.peek) accents(target);
    samplePlayback(clip.image);
    // Both files end in a hold on the same pose as the still.
    clip.timer = setTimeout(stop, duration);
  }

  function leave() {
    clearTimeout(hoverTimer);
    cancelAnimationFrame(hoverFrame);
    hoverFrame = 0;
    pointed?.target.classList.remove('is-pointed');
    pointed = null;
  }

  function steer(event) {
    if (pointed?.target !== event.currentTarget) return;
    pointed.x = event.clientX;
    pointed.y = event.clientY;
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      const { target, rect, x, y } = pointed;
      const unit = v => Math.max(-1, Math.min(1, v * 2 - 1));
      const dx = unit((x - rect.left) / rect.width);
      const dy = unit((y - rect.top) / rect.height);
      target.style.setProperty('--lean', (dx * 2.6).toFixed(1) + 'deg');
      target.style.setProperty('--sway', (dx * 2).toFixed(1) + 'px');
      target.style.setProperty('--lift', (dy - 2).toFixed(1) + 'px');
    });
  }

  function bindSticker(button) {
    button.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse' || !precise.matches || still() || busy()) return;
      leave();
      if (playing && !playing.image) stop();
      pointed = { target: button, rect: button.getBoundingClientRect() };
      button.classList.add('is-pointed');
      steer(event);
      // Ignore pointer flybys. Use the rest of the dwell to decode ahead of play.
      hoverTimer = setTimeout(() => {
        if (playing?.target === button || busy()) return;
        pointed.prepared = prepare(button);
        hoverTimer = setTimeout(() => play(button, true), 110);
      }, 80);
    });
    button.addEventListener('pointermove', steer);
    button.addEventListener('pointerleave', leave);
    button.addEventListener('pointercancel', leave);
    button.addEventListener('click', () => {
      if (busy()) return;
      clearTimeout(hoverTimer);
      idleLevel = 0;
      play(button);
    });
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
    leave();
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
    const figure = actor.cloneNode(true);
    figure.querySelector('img').sizes = Math.ceil(spot.size * 1.22) + 'px';
    node.append(figure);
    showVisitor(node, spot.x, spot.y, 1800);
    source = control;
    play(node);
  }

  function removeCast() {
    visibility?.disconnect();
    inView = false;
    previous = null;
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
      cast.querySelectorAll('button').forEach(bindSticker);
      for (const reason of ['search', 'favorites']) {
        document.body.style.setProperty('--starlight-' + reason, 'url("' + cast.dataset[reason] + '")');
      }
      heading.after(cast);
      if (window.IntersectionObserver) {
        visibility = new IntersectionObserver(([entry]) => {
          inView = entry.isIntersecting;
          if (!inView) {
            leave();
            if (playing?.target !== visitor) stop();
          }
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
    reset();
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
