// SPDX-License-Identifier: MPL-2.0
// BAE. Copyright (C) 2026 ETA Audio LLC.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// background.js: keeps the toolbar icon's colour in step with the settings.
//   green    Purist is on: nothing is processed
//   blue     something is changing the sound: the attenuation bypass,
//            crossfeed, B-Mode, convolution or tube (padded bits is per tab; the popup asks for that)
//   default  none of the above
// It does nothing else, and wakes only when a setting changes.
(() => {
  'use strict';
  const api = globalThis.browser || globalThis.chrome;
  const action = api && (api.action || api.browserAction);
  if (!action || typeof action.setIcon !== 'function') return;

  const WATCHED = { unity: false, trueVolume: false, crossfeed: 'off', beef: 'off', beefDb: '12', convOn: false, irName: '', tube: 'off' };
  const paths = name => (name === 'default'
    ? { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png' }
    : { 16: 'icons/state-' + name + '-16.png', 32: 'icons/state-' + name + '-32.png', 48: 'icons/state-' + name + '-48.png' });

  function stateOf(settings) {
    if (settings.unity) return 'green';
    const feed = ['light', 'medium', 'strong', 'custom', 'mono', 'resistor'].includes(settings.crossfeed);
    const beef = Number(settings.beef) >= 5 && Number(settings.beef) <= 500 && Number(settings.beefDb) !== 0;
    const conv = settings.convOn && !!settings.irName;
    const tube = typeof settings.tube === 'string' && settings.tube !== 'off';
    return settings.trueVolume || feed || beef || conv || tube ? 'blue' : 'default';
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

  // The popup's colours, painted here: a popup closing mid-load can't finish reading the image.
  const STATES = new Set(['default', 'blue', 'green']);
  api.runtime.onMessage.addListener(message => {
    if (!message || message.type !== 'yta-icon' || !STATES.has(message.everywhere)) return;
    Promise.resolve(action.setIcon({ path: paths(message.everywhere) })).catch(() => {});
    if (Number.isInteger(message.tabId) && STATES.has(message.here)) {
      Promise.resolve(action.setIcon({ tabId: message.tabId, path: paths(message.here) })).catch(() => {});
    }
  });
})();

// Site access: YouTube and Spotify come with the install; the user turns any
// other site on from the popup. Scripts for those sites are registered here,
// because listing them in the manifest would ask for every site up front.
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

  // A site was just turned on: register its scripts, then reload its open tabs
  // so they load before the player does. This lives here, not in the popup,
  // because some browsers close the popup while the permission prompt is up.
  api.permissions.onAdded.addListener(({ origins = [] }) => {
    if (!origins.length) return;
    sync().then(() => api.tabs.query({ url: origins }))
      .then(tabs => tabs.forEach(tab => api.tabs.reload(tab.id))).catch(log);
  });
  api.permissions.onRemoved.addListener(() => sync().catch(log));
  api.runtime.onInstalled.addListener(() => sync().catch(log));
  api.runtime.onStartup.addListener(() => sync().catch(log));
})();


// The start of a Bandcamp audio file, for page.js to read its sample rate where
// the page itself isn't allowed to (Safari: see cors.json). bcbits.com only,
// so no page can use this to fetch anything else.
(() => {
  'use strict';
  const api = globalThis.browser || globalThis.chrome;
  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== 'yta-head' || !/^https:\/\/[^/]+\.bcbits\.com\//.test(String(message.url))) return;
    fetch(message.url, { headers: { Range: 'bytes=0-65535' } })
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
