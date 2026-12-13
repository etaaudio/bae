// BAE's own confirmation for a preset link: background.js opens this window with the link's #part.
// Everything shown comes from Preset.read, as text.
(() => {
  const api = globalThis.browser || globalThis.chrome;
  const el = id => document.getElementById(id);
  const finish = (text, bad) => {
    el('ask').hidden = true;
    el('done').hidden = false;
    el('done').textContent = text;
    el('done').classList.toggle('bad', !!bad);
  };
  const preset = Preset.read(location.href);
  if (!preset) { finish('This link isn\u2019t a preset this version of BAE can read.', true); return; }
  document.title = preset.name + ' \u00b7 BAE preset';
  el('name').textContent = preset.name;
  el('lines').replaceChildren(...Preset.describe(preset.values).map(line => Object.assign(document.createElement('li'), { textContent: line })));
  el('ask').hidden = false;
  el('add').focus();
  el('cancel').addEventListener('click', () => window.close());
  el('add').addEventListener('click', async () => {
    try {
      await Preset.add(api, preset);
      finish('Added \u201c' + preset.name + '\u201d. BAE is using it now.');
      setTimeout(() => window.close(), 1500);
    } catch (_) {
      finish('Couldn\u2019t save the preset.', true);
    }
  });
})();
