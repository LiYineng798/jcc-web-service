(() => {
  'use strict';
  if (!document.getElementById('christmasSnowman')) return;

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
    const spot = window.jccSeasonal.findSpot(control, rect, action);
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
  }
  window.jccSeasonal.install({ react: snowman, destroy });
})();
