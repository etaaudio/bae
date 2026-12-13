// On a preset link's page (bestaudioenhancer.com/p#...): ask, naming the preset, then save it and switch to it.
// The page shows its own text for each outcome from data-bae on <html>: added, cancelled or invalid.
(() => {
  const api = globalThis.browser || globalThis.chrome;
  const root = document.documentElement;
  const offer = async () => {
    const preset = Preset.read(location.href);
    if (!preset) { root.dataset.bae = 'invalid'; return; }
    root.dataset.bae = 'asking'; // tells the page BAE is here
    const yes = confirm('Add the BAE preset “' + preset.name + '” and switch to it?\n\n' + Preset.describe(preset.values).join('\n') +
      '\n\nThis replaces your current Tone settings.');
    if (!yes) { root.dataset.bae = 'cancelled'; return; }
    const { presets = [] } = await api.storage.local.get({ presets: [] });
    const saved = presets.filter(p => p.name !== preset.name); // same name: the new one replaces it
    saved.unshift({ name: preset.name, link: Preset.link(preset.name, preset.values) });
    // Purist off, or the preset wouldn't be heard; unityAt so the switch wins over an older one (shared with Lyte).
    await api.storage.local.set({ ...preset.values, unity: false, unityAt: Date.now(), presets: saved.slice(0, 50) });
    root.dataset.bae = 'added';
  };
  offer().catch(() => { root.dataset.bae = 'invalid'; });
  addEventListener('hashchange', () => offer().catch(() => {})); // another link pasted into the same tab
})();
