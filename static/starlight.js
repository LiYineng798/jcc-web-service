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
  let cast, visitor, playing, activeTarget, finish, dismiss, modeObserver;

  // A finite-loop WebP can reopen on its last frame from cache. Mount the looping
  // version for one pass (31 frames at 30 fps), keeping the poster until load.
  function stop() {
    clearTimeout(finish);
    if (!playing) return;
    playing.onload = playing.onerror = null;
    playing.remove();
    playing = activeTarget = null;
  }

  function play(target) {
    if (still() || document.hidden || activeTarget === target) return;
    stop();
    const image = new Image();
    playing = image;
    activeTarget = target;
    image.alt = '';
    image.className = 'starlight-motion';
    image.onload = () => {
      if (!target.isConnected || document.hidden) return stop();
      target.append(image);
      finish = setTimeout(stop, 1020);
    };
    image.onerror = stop;
    image.src = target.querySelector('img').dataset.motion;
  }

  function clearVisitor() {
    clearTimeout(dismiss);
    if (visitor && activeTarget === visitor) stop();
    visitor?.remove();
    visitor = null;
  }

  function reset() {
    stop();
    clearVisitor();
  }

  function react(control, action) {
    if (!control?.isConnected || document.hidden || textOnly()) return;
    const rect = control.getBoundingClientRect();
    if (!rect.width || rect.bottom < 0 || rect.top > innerHeight) return;
    const poster = template.querySelector('[data-reaction="' + action + '"] img');
    if (!poster) return;
    reset();
    const spot = window.jccSeasonal.findSpot(control, rect, action);
    if (!spot) return;
    visitor = document.createElement('span');
    visitor.className = 'starlight-visitor';
    visitor.setAttribute('aria-hidden', 'true');
    visitor.dataset.reaction = action;
    visitor.style.left = (spot.x + scrollX) + 'px';
    visitor.style.top = (spot.y + scrollY) + 'px';
    visitor.style.width = 68 * spot.scale + 'px';
    visitor.append(poster.cloneNode());
    document.body.append(visitor);
    play(visitor);
    dismiss = setTimeout(clearVisitor, 1550);
  }

  function syncCast() {
    reset();
    if (!heading) return;
    if (textOnly()) {
      cast?.remove();
      cast = null;
      return;
    }
    if (!cast) {
      cast = template.firstElementChild.cloneNode(true);
      for (const button of cast.children) {
        button.addEventListener('pointerenter', e => {
          if (e.pointerType === 'mouse') play(button);
        });
        button.addEventListener('click', () => play(button));
      }
      heading.after(cast);
    }
    for (const button of cast.children) button.disabled = !!still();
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
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); }, options);
  window.addEventListener('pagehide', reset, options);
  window.addEventListener('resize', clearVisitor, options);

  window.jccSeasonal.install({
    react,
    destroy() {
      events.abort();
      modeObserver?.disconnect();
      reset();
      cast?.remove();
    },
  });
})();
