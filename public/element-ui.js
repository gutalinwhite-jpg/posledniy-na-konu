(() => {
  const allowed = ['fire', 'water', 'earth', 'air'];
  const labels = { fire: 'fire', water: 'water', earth: 'earth', air: 'air' };
  function activeElement(target) {
    const modal = target?.closest?.('#profileModal,#statsModal,#quickProfileModal,.faction-overlay');
    const fromModal = modal?.dataset?.element || modal?.dataset?.faction;
    return allowed.includes(fromModal) ? fromModal : (allowed.includes(document.body.dataset.element) ? document.body.dataset.element : 'fire');
  }
  function burst(button, element) {
    if (!button || button.disabled) return;
    button.classList.remove('element-press');
    void button.offsetWidth;
    button.classList.add('element-press', `press-${labels[element]}`);
    const fx = document.createElement('span');
    fx.className = `element-hit element-hit-${element}`;
    fx.setAttribute('aria-hidden', 'true');
    button.appendChild(fx);
    window.setTimeout(() => { fx.remove(); button.classList.remove('element-press', `press-${labels[element]}`); }, 720);
  }
  document.addEventListener('pointerdown', e => {
    const button = e.target.closest('button,[role="button"]');
    if (!button) return;
    burst(button, activeElement(button));
  }, { passive: true });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const button = e.target.closest?.('button,[role="button"]');
    if (!button) return;
    burst(button, activeElement(button));
  });
  document.addEventListener('click', e => {
    const button = e.target.closest('button,[role="button"]');
    if (!button) return;
    const modal = button.closest('#profileModal,#statsModal,#quickProfileModal');
    if (modal && !modal.classList.contains('hidden')) modal.dataset.element = document.body.dataset.element || 'fire';
  });
  const observer = new MutationObserver(() => {
    const profile = document.getElementById('profileModal');
    const stats = document.getElementById('statsModal');
    if (profile && !profile.classList.contains('hidden')) profile.dataset.element ||= document.body.dataset.element || 'fire';
    if (stats && !stats.classList.contains('hidden')) stats.dataset.element ||= document.body.dataset.element || 'fire';
  });
  observer.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['class'] });
})();
