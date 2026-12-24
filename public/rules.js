(() => {
  const $ = id => document.getElementById(id);
  const modal = $('rulesModal');
  if (!modal) return;
  const tabs = [[$('rulesTabGame'), $('rulesGamePanel')], [$('rulesTabElements'), $('rulesElementsPanel')]];
  function activate(index) {
    tabs.forEach(([tab, panel], i) => {
      const active = i === index;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
      panel.classList.toggle('hidden', !active);
    });
  }
  tabs.forEach(([tab], i) => tab.addEventListener('click', () => activate(i)));
  $('openRulesBtn')?.addEventListener('click', () => { activate(0); modal.classList.remove('hidden'); });
  $('closeRulesBtn')?.addEventListener('click', () => modal.classList.add('hidden'));
  modal.addEventListener('click', e => { if (e.target === modal) modal.classList.add('hidden'); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !modal.classList.contains('hidden')) modal.classList.add('hidden'); });
})();
