// SPDX-License-Identifier: MPL-2.0
// BAE. Copyright (C) 2026 ETA Audio LLC.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// bridge.js: runs in the extension's own world on YouTube and Spotify pages.
(() => {
  'use strict';
  const api = globalThis.browser || globalThis.chrome;

  // Two BAE copies (store + test) would fight over the same attributes:
  // the first claims the page, others stay out and tell their popup why.
  const claim = document.documentElement;
  const owner = claim && claim.getAttribute('data-yta-owner');
  if (owner && owner !== api.runtime.id) {
    api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (window === window.top && message && (message.type === 'yta-status' || message.type === 'yta-apply')) sendResponse({ duplicate: true });
    });
    return;
  }
  if (claim) claim.setAttribute('data-yta-owner', api.runtime.id);

  // Safari ignores "world": "MAIN"; inject page.js with a script tag instead.
  // ponytail: the tag loads async, a moment after document_start; fine for players that check codecs later
  if (document.documentElement && !document.documentElement.hasAttribute('data-yta-page')) {
    const s = document.createElement('script');
    s.src = api.runtime.getURL('page.js');
    s.onload = () => s.remove();
    document.documentElement.append(s);
  }

  const DEFAULTS = {
    codecs: {}, // per site: { 'youtube.com': { audioCodec, videoCodec } }; unset = Auto
    trueVolume: false, showCodec: true, showAttenuation: true, showSpeed: true, showBuffer: false,
    speed: 1, pitchCorrection: true, unity: false, unityAt: 0, crossfeed: 'off', beef: 'off', beefDb: '12', guardMode: 'limiter', audioPath: 'tap',
    outputId: '', outputLabel: '',
    feedDb: '6', feedHz: '700', feedUs: '280', feedRes: '6', feedSrc: '0', order: 'beef,tube,feed,conv,pad,guard',
    convOn: false, convMix: '100', convTrim: '0', convDelay: '0', convLength: '100', convChannels: 'file', convNorm: true,
    tube: 'off', tubeDrive: '0', tubeMix: '100', tubeHp: '150', tubeCustom: '-40,-58,-73,-86,-98', tubePhase: '1,1,1,1,1'
  };
  // setting -> attribute / localStorage name for page.js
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
  // Per-site codecs: the tab's site, also in embeds (Firefox lacks
  // ancestorOrigins, so an embed uses its own host).
  const tops = location.ancestorOrigins;
  const HOST = (tops && tops.length ? new URL(tops[tops.length - 1]).hostname : location.hostname).replace(/^www\./, '');

  // Write only changes: writes aren't free and a dragged slider pushes dozens of times.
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
    ['feedDb', 'yta-feeddb', /^\d{1,2}(\.5)?$/], // page.js clamps these
    ['feedHz', 'yta-feedhz', /^\d{3,4}$/],
    ['feedUs', 'yta-feedus', /^\d{3}$/],
    ['feedRes', 'yta-feedres', /^\d$/],
    ['feedSrc', 'yta-feedsrc', /^-?\d$/],
    ['order', 'yta-order', /^[a-z]{3,5}(,[a-z]{3,5}){5}$/],
    ['tube', 'yta-tube', [...Object.keys(TUBE_CURVES), ...Object.keys(SATURATORS), 'custom']],
    ['tubeDrive', 'yta-tubedrive', /^\d{1,2}(\.5)?$/], // page.js clamps these
    ['tubeMix', 'yta-tubemix', /^\d{1,3}$/],
    ['tubeHp', 'yta-tubehp', /^\d{1,4}$/],
    ['convMix', 'yta-convmix', /^\d{1,3}$/],
    ['convTrim', 'yta-convtrim', /^-?\d{1,2}(\.5)?$/],
    ['convDelay', 'yta-convdelay', /^\d{1,2}$/],
    ['convLength', 'yta-convlen', /^\d{1,3}$/],
    ['convChannels', 'yta-convch', ['left', 'right', 'swap']],
    ['beef', 'yta-beef', /^\d{1,3}$/], // Hz; page.js clamps to 5-500
    ['beefDb', 'yta-beefdb', /^-?\d{1,2}$/], // page.js clamps to -12..12
    ['audioPath', 'yta-path', ['capture', 'rebuild']],
    ['guardMode', 'yta-guardmode', ['off', 'cap']]
  ];
  const SWITCHES = Object.entries(NAMES);

  // Purist plays only through Tap (other paths decode/capture the sound). The path
  // is read at load, so a page on another path reloads (when in view).
  let loadedPath = '', wasPurist = null;
  // Safari keeps streamed video sound from the engine on Tap: YouTube effects use Rebuild.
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
      // Once the engine holds a video's sound, only a reload releases it.
      loadedPath = 'tap';
      reloadPage();
    } else if (!settings.unity && isTop && path === 'rebuild' && loadedPath !== 'rebuild' && SAFARI && YOUTUBE) {
      loadedPath = 'rebuild'; // Safari effect on: page.js picks the path at load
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
    if (SATURATORS[settings.tube]) sendSaturator(settings.tube, Math.min(24, Math.max(0, Number(settings.tubeDrive) || 0)));
    else sendCustom(settings.tubeCustom + '|' + settings.tubePhase);
    document.dispatchEvent(new Event('yta-settings'));
  };

  const pageStatus = () => {
    document.dispatchEvent(new Event('yta-query'));
    const root = document.documentElement;
    return (root && root.getAttribute('data-yta-status')) || '';
  };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  /* --------------------------- audio output device --------------------------- */

  // Routing to a device needs setSinkId, not in every browser. '' = system output.
  const canRoute = typeof HTMLMediaElement !== 'undefined' &&
    typeof HTMLMediaElement.prototype.setSinkId === 'function';
  // page.js switches (it reaches media elements outside the document).
  let current = { ...DEFAULTS };

  async function outputs() {
    const outputId = current.outputId || '';
    const info = { supported: canRoute, devices: [], named: false, selected: outputId, current: outputId };
    const devices = navigator.mediaDevices;
    if (!canRoute || !devices || typeof devices.enumerateDevices !== 'function') return info;
    try {
      for (const device of await devices.enumerateDevices()) {
        if (device.kind !== 'audiooutput') continue;
        // Chrome's "default" and "communications" entries mirror the system setting.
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

  // Devices are revealed only with mic permission: ask once, then stop the mic.
  async function unlockOutputs() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
  }

  /* -------------------------------- settings -------------------------------- */

  // page.js changed speed (Option + scroll/arrows): publish, save once settled.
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


  // 3.6 made Bypass attenuation full level, ignoring volume; before, it followed
  // the slider and defaulted on, so upgraders start off. Once; `bypassFull` marks it.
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
  // Purist is shared with Lyte: adopt a newer switch from Lyte's bridge here
  // so both play and paint the same.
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

  // Convolution IR: base64 WAV, kept out of settings (can be MB); sent whole.
  const sendIr = data => document.dispatchEvent(new CustomEvent('yta-ir', { detail: typeof data === 'string' ? data : '' }));
  const loadIr = () => api.storage.local.get({ irData: '' }).then(got => sendIr(got.irData), () => {});
  document.addEventListener('yta-ir-query', loadIr);
  loadIr();

  // Tube curves (tube.js, loaded first), for page.js.
  const sendCurves = () => document.dispatchEvent(new CustomEvent('yta-tube-curves', { detail: JSON.stringify({ span: TUBE_SPAN, curves: TUBE_CURVES }) }));
  document.addEventListener('yta-tube-query', sendCurves);
  sendCurves();
  // Custom: built from the harmonic levels (harmonics.js).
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
  // A saturator rides in Custom's slot, its curve drawn at the drive asked for.
  function sendSaturator(name, driveDb) {
    const key = name + '@' + driveDb;
    if (key === customSent) return;
    customSent = key;
    document.dispatchEvent(new CustomEvent('yta-tube-custom', { detail: JSON.stringify(saturatorCurve(name, driveDb, TUBE_SPAN)) }));
  }
  document.addEventListener('yta-tube-query', () => {
    const name = current && current.tube;
    if (SATURATORS[name]) { customSent = ''; sendSaturator(name, Math.min(24, Math.max(0, Number(current.tubeDrive) || 0))); }
    else sendCustom(customSent && !customSent.includes('@') ? customSent : DEFAULTS.tubeCustom, true);
  });

  // Bandcamp file parts page.js can't read (Safari); background.js fetches them.
  // bcbits.com only, checked there too.
  document.addEventListener('yta-head', event => {
    let ask;
    try { ask = JSON.parse(event.detail); } catch (_) { return; }
    if (!ask || !/^yta-head-[a-z0-9]+$/.test(ask.id) || !/^https:\/\/[^/]+\.bcbits\.com\//.test(ask.url)) return;
    const range = /^bytes=\d+-\d+$/.test(ask.range) ? ask.range : undefined;
    Promise.resolve(api.runtime.sendMessage({ type: 'yta-head', url: ask.url, range })).catch(() => null)
      .then(reply => document.dispatchEvent(new CustomEvent(ask.id, { detail: JSON.stringify(reply || null) })));
  });

  /* ------------------------------ popup messages ------------------------------ */

  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') return;

    // Output picker: top page answers, not embeds.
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
      // Experimental gain above 0 dB: deliberately unsaved.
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
    // Embed on another site: answer late so a YouTube page wins.
    if (!document.querySelector('video')) return;
    setTimeout(() => sendResponse(reply), 150);
    return true;
  });
})();
