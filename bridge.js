// SPDX-License-Identifier: MPL-2.0
// BAE. Copyright (C) 2026 ETA Audio LLC.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// bridge.js: runs in the extension's own world on YouTube and Spotify pages.
(() => {
  'use strict';
  const api = globalThis.browser || globalThis.chrome;

  // Two copies of BAE on one page (a store copy and a test copy, say) would
  // fight over the same attributes and both fail. The first claims the page;
  // any other stays out and only tells its popup why.
  const claim = document.documentElement;
  const owner = claim && claim.getAttribute('data-yta-owner');
  if (owner && owner !== api.runtime.id) {
    api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (window === window.top && message && (message.type === 'yta-status' || message.type === 'yta-apply')) sendResponse({ duplicate: true });
    });
    return;
  }
  if (claim) claim.setAttribute('data-yta-owner', api.runtime.id);

  // Safari ignores "world": "MAIN", so page.js stopped in this world without
  // marking the page. Load it into the page's world with a script tag instead.
  // ponytail: the tag loads async, a moment after document_start; fine for players that check codecs later
  if (document.documentElement && !document.documentElement.hasAttribute('data-yta-page')) {
    const s = document.createElement('script');
    s.src = api.runtime.getURL('page.js');
    s.onload = () => s.remove();
    document.documentElement.append(s);
  }

  const DEFAULTS = {
    codecs: {}, // per site: { 'youtube.com': { audioCodec, videoCodec } }; a site never set plays on Auto
    trueVolume: false, showCodec: true, showAttenuation: true, showSpeed: true, showBuffer: false,
    speed: 1, pitchCorrection: true, unity: false, unityAt: 0, crossfeed: 'off', beef: 'off', beefDb: '12', guardMode: 'limiter', audioPath: 'tap',
    outputId: '', outputLabel: '',
    feedDb: '6', feedHz: '700', feedUs: '280', feedRes: '6', feedSrc: '0', order: 'beef,tube,feed,conv,pad,guard',
    convOn: false, convMix: '100', convTrim: '0', convDelay: '0', convLength: '100', convChannels: 'file', convNorm: true,
    tube: 'off', tubeDrive: '0', tubeMix: '100', tubeCustom: '-40,-58,-73,-86,-98', tubePhase: '1,1,1,1,1'
  };
  // setting -> attribute / localStorage name read by page.js
  const NAMES = {
    trueVolume: 'yta-truevol',
    showCodec: 'yta-showcodec',
    showAttenuation: 'yta-showatten',
    showSpeed: 'yta-showspeed',
    showBuffer: 'yta-showbuf',
    pitchCorrection: 'yta-pitch',
    unity: 'yta-unity',
    convOn: 'yta-conv',
    convNorm: 'yta-convnorm'
  };
  const isTop = window === window.top;
  // Codec choices are per site: the tab's site, also inside an embedded player
  // (Firefox has no ancestorOrigins, so there an embed goes by its own host).
  const tops = location.ancestorOrigins;
  const HOST = (tops && tops.length ? new URL(tops[tops.length - 1]).hostname : location.hostname).replace(/^www\./, '');

  // Publish one value for page.js. Writing to the page and to localStorage is
  // not free, and most values are unchanged from one push to the next (a
  // dragged slider pushes dozens of times), so only real changes are written.
  const published = new Map();
  const publish = (name, value) => {
    if (published.get(name) === value) return;
    published.set(name, value);
    const root = document.documentElement;
    if (root) root.setAttribute('data-' + name, value);
    else published.delete(name); // no page yet: write it next time
    try { localStorage.setItem(name, value); } catch (_) { /* storage blocked in this frame */ }
  };
  const CHOICES = [
    ['audioCodec', 'yta-audio', /^[a-z0-9.-]{1,16}$/], // any codec family id
    ['videoCodec', 'yta-video', /^[a-z0-9.-]{1,16}$/],
    ['crossfeed', 'yta-xfeed', ['light', 'medium', 'strong', 'custom', 'mono', 'resistor']],
    ['feedDb', 'yta-feeddb', /^\d{1,2}(\.5)?$/], // page.js keeps these to their ranges
    ['feedHz', 'yta-feedhz', /^\d{3,4}$/],
    ['feedUs', 'yta-feedus', /^\d{3}$/],
    ['feedRes', 'yta-feedres', /^\d$/],
    ['feedSrc', 'yta-feedsrc', /^-?\d$/],
    ['order', 'yta-order', /^[a-z]{3,5}(,[a-z]{3,5}){5}$/],
    ['tube', 'yta-tube', [...Object.keys(TUBE_CURVES), 'custom']],
    ['tubeDrive', 'yta-tubedrive', /^\d{1,2}(\.5)?$/], // page.js keeps these to their ranges
    ['tubeMix', 'yta-tubemix', /^\d{1,3}$/],
    ['convMix', 'yta-convmix', /^\d{1,3}$/],
    ['convTrim', 'yta-convtrim', /^-?\d{1,2}(\.5)?$/],
    ['convDelay', 'yta-convdelay', /^\d{1,2}$/],
    ['convLength', 'yta-convlen', /^\d{1,3}$/],
    ['convChannels', 'yta-convch', ['left', 'right', 'swap']],
    ['beef', 'yta-beef', /^\d{1,3}$/], // the Hz; page.js keeps it to 5-500
    ['beefDb', 'yta-beefdb', /^-?\d{1,2}$/], // the shelf's amount; page.js keeps it to -12..12
    ['audioPath', 'yta-path', ['capture', 'rebuild']],
    ['guardMode', 'yta-guardmode', ['off', 'cap']]
  ];
  const SWITCHES = Object.entries(NAMES);

  // Purist plays only through Tap: the other paths decode or capture the sound
  // themselves. page.js reads the path once, at load, so a page already on
  // another path is reloaded (when it is in view) to switch.
  let loadedPath = '', wasPurist = null;
  // Safari keeps a streamed video's sound from the audio engine on Tap, so on
  // YouTube, with an effect on, BAE plays it through Rebuild instead.
  const SAFARI = /^((?!chrome|chromium|android).)*safari/i.test(navigator.userAgent);
  const YOUTUBE = /(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname);
  const effectsOn = s => [s.beef, s.tube, s.crossfeed].some(v => v && v !== 'off') || !!(s.convOn && s.irName);
  const engineAttached = () => { try { return !!JSON.parse(pageStatus() || '{}').padOn; } catch (_) { return false; } };
  const reloadPage = () => {
    if (document.visibilityState === 'visible') location.reload();
    else document.addEventListener('visibilitychange', reloadPage, { once: true });
  };
  const push = all => {
    const site = (all.codecs && all.codecs[HOST]) || {};
    const settings = { ...all, audioCodec: site.audioCodec, videoCodec: site.videoCodec };
    if (settings.unity && settings.audioPath !== 'tap') {
      settings.audioPath = 'tap';
      Promise.resolve(api.storage.local.set({ audioPath: 'tap' })).catch(() => {});
    } else if (!settings.unity && SAFARI && YOUTUBE && settings.audioPath === 'tap' && effectsOn(settings)) {
      settings.audioPath = 'rebuild'; // this page only; the saved choice stays Tap
    }
    const path = ['capture', 'rebuild'].includes(settings.audioPath) ? settings.audioPath : 'tap';
    if (!loadedPath) loadedPath = path;
    else if (settings.unity && !wasPurist && isTop && (loadedPath !== 'tap' || engineAttached())) {
      // Once the audio engine holds a video's sound, only a reload lets go of it.
      loadedPath = 'tap';
      reloadPage();
    } else if (!settings.unity && isTop && path === 'rebuild' && loadedPath !== 'rebuild' && SAFARI && YOUTUBE) {
      loadedPath = 'rebuild'; // an effect came on in Safari: page.js picks the path at load
      reloadPage();
    }
    wasPurist = !!settings.unity;
    for (const [key, name] of SWITCHES) publish(name, settings[key] ? '1' : '0');
    const speed = parseFloat(settings.speed);
    publish('yta-speed', String(Number.isFinite(speed) && speed >= 0.25 && speed <= 4 ? speed : 1));
    for (const [key, name, allowed] of CHOICES) {
      const ok = Array.isArray(allowed) ? allowed.includes(settings[key]) : typeof settings[key] === 'string' && allowed.test(settings[key]);
      publish(name, ok ? settings[key] : 'auto');
    }
    publish('yta-output', typeof settings.outputId === 'string' ? settings.outputId : '');
    publish('yta-unity-at', String(Number(settings.unityAt) || 0));
    sendCustom(settings.tubeCustom + '|' + settings.tubePhase);
    document.dispatchEvent(new Event('yta-settings'));
  };

  // Ask page.js what is going on and read back its answer.
  const pageStatus = () => {
    document.dispatchEvent(new Event('yta-query'));
    const root = document.documentElement;
    return (root && root.getAttribute('data-yta-status')) || '';
  };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  /* --------------------------- audio output device --------------------------- */

  // Sending a media element's sound to a chosen device needs setSinkId, which
  // not every browser has. '' means "whatever the system output is".
  const canRoute = typeof HTMLMediaElement !== 'undefined' &&
    typeof HTMLMediaElement.prototype.setSinkId === 'function';
  // page.js does the actual switching, since it can reach media elements
  // that are not in the document. This side lists devices and keeps the choice.
  let current = { ...DEFAULTS };

  // What the popup needs to draw the output picker.
  async function outputs() {
    const outputId = current.outputId || '';
    const info = { supported: canRoute, devices: [], named: false, selected: outputId, current: outputId };
    const devices = navigator.mediaDevices;
    if (!canRoute || !devices || typeof devices.enumerateDevices !== 'function') return info;
    try {
      for (const device of await devices.enumerateDevices()) {
        if (device.kind !== 'audiooutput') continue;
        // Chrome's "default" and "communications" entries just mirror the system setting.
        if (!device.deviceId || device.deviceId === 'default' || device.deviceId === 'communications') continue;
        info.devices.push({ id: device.deviceId, label: device.label || '' });
      }
    } catch (_) { /* leave the list empty */ }
    info.named = info.devices.some(device => device.label);
    try {
      const status = JSON.parse(pageStatus());
      if (typeof status.sink === 'string') info.current = status.sink;
    } catch (_) { /* nothing playing yet */ }
    return info;
  }

  // Browsers only reveal output devices to a site that has been allowed to use
  // the microphone. Ask once, then switch the microphone straight off again.
  async function unlockOutputs() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
  }

  /* -------------------------------- settings -------------------------------- */

  // page.js changed the speed itself (Option + scroll or arrows). Keep the
  // published value in step and save it once the scrolling has settled.
  let saveTimer = null;
  document.addEventListener('yta-speed-request', () => {
    const root = document.documentElement;
    const speed = parseFloat(root && root.getAttribute('data-yta-speed-request'));
    if (!Number.isFinite(speed) || speed < 0.25 || speed > 4) return;
    if (current) current.speed = speed;
    publish('yta-speed', String(speed));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      Promise.resolve(api.storage.local.set({ speed })).catch(() => {});
    }, 300);
  });


  // 3.6 made Bypass attenuation play at full level, ignoring the volume slider.
  // Before, it followed the slider and was on by default, so anyone coming from
  // an earlier version starts with it off rather than suddenly at full level.
  // Done once, before any page gets the settings; `bypassFull` remembers it.
  const upgrade = settings => {
    if (settings.bypassFull) return settings;
    api.storage.local.set({ trueVolume: false, bypassFull: true }).catch(() => {});
    return { ...settings, trueVolume: false, bypassFull: true };
  };
  let mine = null; // the saved settings, for adopt()
  const load = () => api.storage.local.get({ ...DEFAULTS, bypassFull: false }).then(settings => {
    current = upgrade({ ...DEFAULTS, ...settings });
    mine = current;
    push(current);
    adopt();
  }, () => {});
  // Purist is shared with Lyte: when its bridge on this page holds a newer
  // switch than ours, take it on, so both play the same and both icons agree.
  const adopt = () => {
    const root = document.documentElement;
    const at = root ? Number(root.getAttribute('data-lyte-unity-at')) || 0 : 0;
    if (!at || !mine) return;
    const on = root.getAttribute('data-lyte-unity') === '1';
    if (at > (Number(mine.unityAt) || 0) && on !== !!mine.unity) api.storage.local.set({ unity: on, unityAt: at }).catch(() => {});
  };
  document.addEventListener('lyte-settings', adopt);

  load();
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.irData) sendIr(changes.irData.newValue);
    if (Object.keys(changes).some(key => key !== 'irData')) load();
  });

  // The impulse response for convolution: a WAV the popup saved as base64,
  // kept out of the settings above because it can be megabytes. Sent to
  // page.js whole, when it changes and whenever page.js asks.
  const sendIr = data => document.dispatchEvent(new CustomEvent('yta-ir', { detail: typeof data === 'string' ? data : '' }));
  const loadIr = () => api.storage.local.get({ irData: '' }).then(got => sendIr(got.irData), () => {});
  document.addEventListener('yta-ir-query', loadIr);
  loadIr();

  // The Tube stage's curves (tube.js, loaded just before this file), for page.js.
  const sendCurves = () => document.dispatchEvent(new CustomEvent('yta-tube-curves', { detail: JSON.stringify({ span: TUBE_SPAN, curves: TUBE_CURVES }) }));
  document.addEventListener('yta-tube-query', sendCurves);
  sendCurves();
  // Custom: built here from the five harmonic levels (harmonics.js), sent when they change.
  let customSent = '';
  function sendCustom(text, again) { // text: "levels|phases"
    const [levelText, phaseText] = String(text).split('|');
    const levels = parseHarmonics(levelText) || parseHarmonics(DEFAULTS.tubeCustom);
    const phases = parsePhases(phaseText);
    const key = levels.join(',') + '|' + phases.join(',');
    if (key === customSent && !again) return;
    customSent = key;
    document.dispatchEvent(new CustomEvent('yta-tube-custom', { detail: JSON.stringify(harmonicsCurve(levels, TUBE_SPAN, phases)) }));
  }
  document.addEventListener('yta-tube-query', () => sendCustom(customSent || DEFAULTS.tubeCustom, true));

  // page.js asks for the start of a Bandcamp file it can't read itself
  // (Safari); the background script fetches it. Only bcbits.com, checked there too.
  document.addEventListener('yta-head', event => {
    let ask;
    try { ask = JSON.parse(event.detail); } catch (_) { return; }
    if (!ask || !/^yta-head-[a-z0-9]+$/.test(ask.id) || !/^https:\/\/[^/]+\.bcbits\.com\//.test(ask.url)) return;
    Promise.resolve(api.runtime.sendMessage({ type: 'yta-head', url: ask.url })).catch(() => null)
      .then(reply => document.dispatchEvent(new CustomEvent(ask.id, { detail: JSON.stringify(reply || null) })));
  });

  /* ------------------------------ popup messages ------------------------------ */

  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') return;

    // Output picker: answered by the page itself, not by embedded frames.
    if (message.type === 'yta-outputs' || message.type === 'yta-output-set' || message.type === 'yta-output-unlock') {
      if (!isTop) return;
      let work = Promise.resolve();
      if (message.type === 'yta-output-set') {
        current.outputId = typeof message.id === 'string' ? message.id : '';
        current.outputLabel = String(message.label || '');
        push(current);
        work = Promise.resolve(api.storage.local.set({ outputId: current.outputId, outputLabel: current.outputLabel }))
          .catch(() => {})
          .then(() => pause(250)); // give the player a moment to switch
      } else if (message.type === 'yta-output-unlock') {
        work = unlockOutputs();
      }
      work.then(outputs, error => outputs().then(info => ({ ...info, error: (error && error.name) || 'Error' })))
        .then(sendResponse, () => sendResponse(null));
      return true;
    }

    if (message.type !== 'yta-status' && message.type !== 'yta-apply' && message.type !== 'yta-pad') return;
    if (message.type === 'yta-pad') {
      // Experimental gain above 0 dB. Deliberately not saved anywhere: it
      // lives on this page only and is gone when the page reloads.
      const db = Math.round(Math.min(20, Math.max(-20, Number(message.db) || 0)) * 10) / 10;
      const html = document.documentElement;
      if (html) html.setAttribute('data-yta-pad', String(db));
      document.dispatchEvent(new Event('yta-settings'));
    }
    if (message.type === 'yta-apply') {
      current = { ...DEFAULTS, ...current, ...(message.settings || {}) };
      push(current);
    }

    const status = pageStatus();
    const root = document.documentElement;
    const reply = {
      host: HOST,
      pageScript: !!root && root.getAttribute('data-yta-page') === '1',
      status
    };
    if (isTop) {
      sendResponse(reply);
      return;
    }
    // Embedded player on another site: answer late, so a YouTube page always wins.
    if (!document.querySelector('video')) return;
    setTimeout(() => sendResponse(reply), 150);
    return true;
  });
})();
