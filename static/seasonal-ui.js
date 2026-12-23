(() => {
  'use strict';

  const clock = document.currentScript.dataset;
  // Use the server's remaining time, independent of the visitor's timezone.
  const navigation = performance.getEntriesByType('navigation')[0];
  const elapsed = navigation ? performance.now() - navigation.responseStart : 0;
  let due = Date.now() + Number(clock.delay) - elapsed;
  let timer;
  let updating = false;

  function removeDecorations() {
    window.jccChristmas?.destroy();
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
    const style = fragment.querySelector('#christmasStyle');
    if (!style) return;
    await loadAsset(style);
    if (Date.now() >= due) return;
    document.head.append(fragment.querySelector('#christmasSnowman'));
    const heading = document.querySelector('[data-home-library] .hero-grid > h1');
    if (heading) {
      const header = fragment.querySelector('#christmasHeader').content;
      document.querySelector('.nav-bar .brand-mark').append(header.querySelector('.christmas-logo-hat'));
      const title = header.querySelector('.christmas-title');
      heading.replaceWith(title);
      title.append(heading);
    }
    const script = document.createElement('script');
    script.id = 'christmasEffects';
    script.src = fragment.querySelector('#christmasEffects').getAttribute('src');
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
