// SPDX-License-Identifier: MPL-2.0
// BAE. Copyright (C) 2026 ETA Audio LLC.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// background.js: toolbar icon colour follows the settings.
//   green    Purist: nothing processed
//   coral    a Tone effect on: B-Mode, Harmonics, saturator, crossfeed or convolution (their colour in the popup)
//   blue     attenuation bypass
//            (padded bits is per tab: the popup paints it)
//   default  none of the above
// Wakes only when a setting changes.
(() => {
  'use strict';
  const api = globalThis.browser || globalThis.chrome;
  const action = api && (api.action || api.browserAction);
  if (!action || typeof action.setIcon !== 'function') return;

  const WATCHED = { unity: false, trueVolume: false, crossfeed: 'off', beef: 'off', beefDb: '12', convOn: false, irName: '', tube: 'off', satOn: false };
  const paths = name => (name === 'default'
    ? { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png' }
    : { 16: 'icons/state-' + name + '-16.png', 32: 'icons/state-' + name + '-32.png', 48: 'icons/state-' + name + '-48.png' });

  function stateOf(settings) {
    if (settings.unity) return 'green';
    const feed = typeof settings.crossfeed === 'string' && settings.crossfeed !== 'off';
    const beef = Number(settings.beef) >= 5 && Number(settings.beef) <= 500 && Number(settings.beefDb) !== 0;
    const conv = settings.convOn && !!settings.irName;
    const tube = typeof settings.tube === 'string' && settings.tube !== 'off';
    const sat = !!settings.satOn;
    if (tube || sat || feed || beef || conv) return 'coral';
    return settings.trueVolume ? 'blue' : 'default';
  }

  function refresh() {
    Promise.resolve(api.storage.local.get(WATCHED))
      .then(settings => action.setIcon({ path: paths(stateOf(settings)) }))
      .catch(() => { /* the icon keeps its last colour */ });
  }

  api.storage.onChanged.addListener((_changes, area) => { if (area === 'local') refresh(); });
  if (api.runtime.onStartup) api.runtime.onStartup.addListener(refresh);
  if (api.runtime.onInstalled) api.runtime.onInstalled.addListener(refresh);
  refresh();

  // Popup's tab with unsaved gain: painted here, as a closing popup can't finish reading the image.
  api.runtime.onMessage.addListener(message => {
    if (!message || message.type !== 'yta-icon' || !Number.isInteger(message.tabId)) return;
    Promise.resolve(api.storage.local.get(WATCHED)).then(settings => {
      const base = stateOf(settings);
      const state = base === 'default' && Number(message.pad) > 0 ? 'blue' : base; // gain alone: blue; Purist and Tone keep theirs
      return action.setIcon({ tabId: message.tabId, path: paths(state) });
    }).catch(() => {});
  });
})();

// Other sites' scripts are registered here: listing them in the manifest
// would ask for every site up front.
(() => {
  'use strict';
  const api = globalThis.browser || globalThis.chrome;
  if (!api || !api.scripting || !api.permissions) return;
  const BUILT_IN = new Set(api.runtime.getManifest().host_permissions);
  const SCRIPTS = [{ id: 'page', js: ['page.js'], world: 'MAIN' }, { id: 'bridge', js: ['tube.js', 'harmonics.js', 'bridge.js'] }];

  async function sync() {
    const { origins = [] } = await api.permissions.getAll();
    const extra = origins.filter(origin => !BUILT_IN.has(origin));
    try { await api.scripting.unregisterContentScripts(); } catch (_) { /* none registered */ }
    if (!extra.length) return;
    await api.scripting.registerContentScripts(SCRIPTS.map(script => ({
      ...script, matches: extra, runAt: 'document_start', allFrames: true, persistAcrossSessions: true
    })));
  }
  const log = error => console.error('BAE site access:', error);

  // Site turned on: register scripts, reload its tabs before the player loads.
  // Here, not in the popup: some browsers close it during the permission prompt.
  api.permissions.onAdded.addListener(({ origins = [] }) => {
    if (!origins.length) return;
    sync().then(() => api.tabs.query({ url: origins }))
      .then(tabs => tabs.forEach(tab => api.tabs.reload(tab.id))).catch(log);
  });
  api.permissions.onRemoved.addListener(() => sync().catch(log));
  api.runtime.onInstalled.addListener(() => sync().catch(log));
  api.runtime.onStartup.addListener(() => sync().catch(log));
})();


// Bandcamp files for page.js, which Safari blocks (see cors.json): the start for the sample rate, and in
// Safari the whole track, 1 MB at a time, for the local copy the effects can hear.
// bcbits.com only, so nothing else can be fetched; at most 2 MB per request.
(() => {
  'use strict';
  const api = globalThis.browser || globalThis.chrome;
  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== 'yta-head' || !/^https:\/\/[^/]+\.bcbits\.com\//.test(String(message.url))) return;
    const m = /^bytes=(\d+)-(\d+)$/.exec(String(message.range || 'bytes=0-65535'));
    if (!m || Number(m[2]) < Number(m[1]) || Number(m[2]) - Number(m[1]) >= 2 << 20) return;
    fetch(message.url, { headers: { Range: m[0] } })
      .then(r => (r.ok ? r.arrayBuffer().then(data => {
        const b = new Uint8Array(data);
        let text = '';
        for (let i = 0; i < b.length; i += 8192) text += String.fromCharCode(...b.subarray(i, i + 8192));
        return { b64: btoa(text), range: r.headers.get('content-range') };
      }) : null))
      .then(sendResponse, () => sendResponse(null));
    return true;
  });
})();

// Preset links: bestaudioenhancer.com/p hands BAE the link's #part, as { type: 'bae-preset', hash }.
// In Chrome the page sends it itself (externally_connectable: no site access, so no permission prompt);
// in Firefox and Safari share.js, the content script on that page, passes it on. Either way BAE asks
// in its own window (add-preset.html), which reads and checks the preset.
(() => {
  'use strict';
  const api = globalThis.browser || globalThis.chrome;
  const SITE = /^https:\/\/(www\.)?bestaudioenhancer\.com\/p([?#]|$)/;
  const handle = (message, sender, sendResponse) => {
    if (!message || message.type !== 'bae-preset') return;
    if (typeof message.hash !== 'string' || message.hash.length > 2000 || !SITE.test(sender.url || '')) { sendResponse({ ok: false }); return; }
    const url = api.runtime.getURL('add-preset.html#' + message.hash);
    Promise.resolve(api.windows ? api.windows.create({ url, type: 'popup', width: 380, height: 340 }) : api.tabs.create({ url }))
      .catch(() => api.tabs.create({ url }))
      .then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true; // answers after the window opens
  };
  api.runtime.onMessage.addListener(handle);
  if (api.runtime.onMessageExternal) api.runtime.onMessageExternal.addListener(handle);
})();
