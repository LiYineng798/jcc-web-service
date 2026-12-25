(function initHomeTransitions(global) {
  'use strict';

  function createLineupLoader({ container, count = 3 }) {
    let wrapper = null;

    function createSkeletonCard() {
      const card = document.createElement('article');
      card.className = 'lineup-card t-skel-card';
      card.setAttribute('aria-hidden', 'true');
      card.innerHTML = `<div class="t-skel-heading"><span class="t-skel-block t-skel-title"></span><span class="t-skel-block t-skel-rank"></span></div>
        <div class="t-skel-byline"><span class="t-skel-block t-skel-avatar"></span><span class="t-skel-block t-skel-name"></span><span class="t-skel-block t-skel-date"></span></div>
        <div class="t-skel-code"><span class="t-skel-block t-skel-label"></span><span class="t-skel-block t-skel-code-text"></span><span class="t-skel-block t-skel-copy"></span></div>
        <div class="t-skel-footer"><div class="t-skel-social">${'<span class="t-skel-block t-skel-action"></span>'.repeat(3)}</div><div class="t-skel-utilities"><span class="t-skel-block t-skel-action"></span><span class="t-skel-block t-skel-action"></span></div></div>`;
      return card;
    }

    function createWrapper(withSkeletons) {
      wrapper = document.createElement('div');
      wrapper.className = 't-skel';
      const skeleton = document.createElement('div');
      skeleton.className = 't-skel-skeleton is-pulsing';
      if (withSkeletons) {
        for (let index = 0; index < count; index += 1) skeleton.append(createSkeletonCard());
      }
      const content = document.createElement('div');
      content.className = 't-skel-content';
      wrapper.append(skeleton, content);
      return wrapper;
    }

    function showLoading() {
      const nextWrapper = createWrapper(true);
      container.replaceChildren(nextWrapper);
    }

    function reveal(nodes, options = {}) {
      if (!nodes.length) {
        container.replaceChildren();
        wrapper = null;
        return;
      }
      if (!wrapper || !container.contains(wrapper)) {
        const nextWrapper = createWrapper(false);
        nextWrapper.classList.add('is-resetting');
        container.replaceChildren(nextWrapper);
      }
      const content = wrapper.querySelector('.t-skel-content');
      content.replaceChildren(...nodes);
      if (!options.animate) {
        wrapper.classList.add('is-resetting', 'is-revealed');
        void wrapper.offsetWidth;
        wrapper.classList.remove('is-resetting');
        return;
      }
      wrapper.classList.add('is-resetting');
      wrapper.classList.remove('is-revealed');
      void wrapper.offsetWidth;
      wrapper.classList.remove('is-resetting');
      global.requestAnimationFrame(() => {
        if (wrapper && container.contains(wrapper)) wrapper.classList.add('is-revealed');
      });
    }

    function fail() {
      if (wrapper && container.contains(wrapper) && !wrapper.classList.contains('is-revealed')) {
        container.replaceChildren();
      }
      wrapper = null;
    }

    function reset() {
      container.replaceChildren();
      wrapper = null;
    }

    return { showLoading, reveal, fail, reset };
  }

  global.JccHomeTransitions = {
    createLineupLoader,
  };
})(window);
