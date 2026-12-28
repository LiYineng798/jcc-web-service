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
  let idleTimer, previous, inView = false;
  let sampled = false, simplify = false;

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
    idleTimer = setTimeout(() => {
      if (!playing && !visitor && !document.querySelector('dialog[open], input:focus, textarea:focus')
          && !cast.matches(':hover, :focus-within')) {
        const visible = [...cast.querySelectorAll('button')].filter(button => button.offsetWidth);
        const choices = visible.filter(button => button !== previous);
        const next = choices[Math.floor(Math.random() * choices.length)] || visible[0];
        if (next) {
          previous = next;
          play(next);
          return;
        }
      }
      scheduleIdle();
    }, 11000 + Math.random() * 8000);
  }

  // Sample once, while a clip is actually visible. Repeated slow frames
  // matter more than a single slow decode. No frame callbacks during idle.
  function samplePlayback(image) {
    if (sampled) return;
    sampled = true;
    let last, frames = 0, slow = 0;
    requestAnimationFrame(function measure(now) {
      if (playing?.image !== image || document.hidden) return;
      if (last !== undefined && now - last > 40) slow++;
      last = now;
      if (++frames < 8) requestAnimationFrame(measure);
      else simplify = slow >= 5;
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

  function clearVisitor() {
    clearTimeout(dismiss);
    if (playing?.target === visitor) stop();
    visitor?.remove();
    visitor = null;
  }

  function reset() {
    clearTimeout(idleTimer);
    stop();
    clearVisitor();
  }

  function react(control, action) {
    if (!control?.isConnected || document.hidden || textOnly()) return;
    const rect = control.getBoundingClientRect();
    if (!rect.width || rect.bottom < 0 || rect.top > innerHeight) return;
    const actor = template.querySelector('[data-reaction="' + action + '"] .starlight-actor');
    if (!actor) return;
    reset();
    const spot = window.jccSeasonal.findSpot(control, rect, action, { sticker: true });
    if (!spot) return scheduleIdle();
    visitor = document.createElement('span');
    visitor.className = 'starlight-visitor';
    visitor.setAttribute('aria-hidden', 'true');
    visitor.dataset.reaction = action;
    visitor.style.left = (spot.x + scrollX) + 'px';
    visitor.style.top = (spot.y + scrollY) + 'px';
    visitor.style.width = spot.size + 'px';
    visitor.append(actor.cloneNode(true));
    document.body.append(visitor);
    play(visitor);
    dismiss = setTimeout(clearVisitor, 1800);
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
      for (const button of cast.querySelectorAll('button')) {
        button.addEventListener('pointerenter', e => {
          if (e.pointerType === 'mouse') play(button);
        });
        button.addEventListener('click', () => play(button));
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
    destroy() {
      events.abort();
      modeObserver?.disconnect();
      reset();
      removeCast();
    },
  });
})();
