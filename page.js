// SPDX-License-Identifier: MPL-2.0
// BAE. Copyright (C) 2026 ETA Audio LLC.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// page.js: runs in the page's own JS world (YouTube, Spotify), before the site's code.
// Written from scratch for this extension. No third-party code.
(() => {
  'use strict';

  // Wrong world ("world": "MAIN" ignored): nothing here would work.
  const ext = globalThis.browser || globalThis.chrome;
  if (ext && ext.runtime && ext.runtime.id) return;
  if (window.__baePage) return;
  window.__baePage = true; // Lyte sees this and merges codec picks with BAE's
  window.__ytaPage = true; // Lyte 1.6 and older stand down on this if BAE loads first

  /* ------------------------------ settings ------------------------------ */

  const rootEl = () => document.documentElement;

  // bridge.js sets data-<name> on <html>; until then (or if unusable), use the last load's value.
  function readRaw(name, usable) {
    const el = rootEl();
    const value = el ? el.getAttribute('data-' + name) : null;
    if (usable(value)) return value;
    try { return localStorage.getItem(name); } catch (_) { return null; }
  }
  const isBit = v => v === '0' || v === '1';
  const readSwitch = name => readRaw(name, isBit) !== '0'; // on unless turned off
  const readOff = name => readRaw(name, isBit) === '1';    // off unless turned on
  const readText = name => readRaw(name, v => v !== null) ?? '';
  function readNumber(name, fallback) {
    const n = parseFloat(readRaw(name, v => v !== null && v !== ''));
    return Number.isFinite(n) && n >= 0.25 && n <= 4 ? n : fallback;
  }
  function readChoice(name, allowed, fallback = 'auto') {
    const value = readText(name);
    return allowed.includes(value) ? value : fallback;
  }
  const readCodec = name => { const v = readText(name); return /^[a-z0-9.-]{1,16}$/.test(v) ? v : 'auto'; };
  // With Lyte present, Lyte's codec pick wins if both extensions picked one.
  const lyteHere = () => window.__lytePage === true;
  const lytePick = name => {
    const value = lyteHere() && rootEl() ? rootEl().getAttribute('data-' + name) : null;
    return /^[a-z0-9.-]{1,16}$/.test(value || '') ? value : 'auto';
  };
  const mergedCodec = (mine, lytes) => (lytePick(lytes) !== 'auto' ? lytePick(lytes) : readCodec(mine));

  // Codec choice and attenuation bypass are YouTube-only.
  const HOST = (typeof location !== 'undefined' && location.hostname) || '';
  const SITE = /(^|\.)youtube(-nocookie)?\.com$/.test(HOST) ? 'youtube'
    : /(^|\.)spotify\.com$/.test(HOST) ? 'spotify' : 'other';

  const settings = {
    unity: readOff('yta-unity'),
    output: readText('yta-output'),
    speed: readNumber('yta-speed', 1),
    pitchCorrection: readSwitch('yta-pitch'),
    audioCodec: mergedCodec('yta-audio', 'lyte-audio'),
    videoCodec: mergedCodec('yta-video', 'lyte-video'),
    trueVolume: readOff('yta-truevol'),
    showCodec: readSwitch('yta-showcodec'),
    showAttenuation: readSwitch('yta-showatten'),
    showSpeed: readSwitch('yta-showspeed'),
    showBuffer: readOff('yta-showbuf')
  };

  // Audio path (see "other ways of getting at the sound"); read once at load.
  const audioPath = readChoice('yta-path', ['capture', 'rebuild'], 'tap');
  // Rebuild decodes AAC itself, so always ask for AAC.
  const audioChoice = () => (audioPath === 'rebuild' ? 'aac' : settings.audioCodec);

  function markAlive() {
    const el = rootEl();
    if (el) el.setAttribute('data-yta-page', '1');
  }
  markAlive();

  function wrap(owner, name, build) {
    if (!owner || typeof owner[name] !== 'function') return;
    owner[name] = build(owner[name]);
  }

  const wanted = kind => (kind === 'audio' ? audioChoice() : settings.videoCodec);

  /* ------------- codecs: what the site offers, what the browser plays, forcing one ------------- */

  // Format questions are noted (site offers); a forced codec makes every other family answer "no".
  // [family, name, codec-id pattern, probe type]
  const CODECS = {
    audio: [
      ['aac', 'AAC', /^mp4a\.40|^mp4a$|^aac/, 'audio/mp4; codecs="mp4a.40.2"'],
      ['mp3', 'MP3', /^mp4a\.(69|6b)|^mp3/, 'audio/mpeg'],
      ['opus', 'Opus', /^opus/, 'audio/webm; codecs="opus"'],
      ['vorbis', 'Vorbis', /^vorbis/, 'audio/webm; codecs="vorbis"'],
      ['flac', 'FLAC', /^flac/, 'audio/mp4; codecs="flac"'],
      ['alac', 'ALAC', /^alac/, 'audio/mp4; codecs="alac"'],
      ['ac-3', 'Dolby Digital', /^ac-3|^mp4a\.a5/, 'audio/mp4; codecs="ac-3"'],
      ['ec-3', 'Dolby Digital Plus', /^ec-3|^mp4a\.a6/, 'audio/mp4; codecs="ec-3"'],
      ['ac-4', 'Dolby AC-4', /^ac-4/, 'audio/mp4; codecs="ac-4.02.01.01"'],
      ['pcm', 'PCM', /^(ipcm|fpcm|lpcm|pcm)/, 'audio/wav']
    ],
    video: [
      ['h264', 'H.264', /^avc[13]/, 'video/mp4; codecs="avc1.640028"'],
      ['hevc', 'HEVC', /^(hvc1|hev1)/, 'video/mp4; codecs="hvc1.1.6.L120.90"'],
      ['dovi', 'Dolby Vision', /^(dvh1|dvhe|dva1|dvav)/, 'video/mp4; codecs="dvh1.05.06"'],
      ['vp8', 'VP8', /^vp0?8/, 'video/webm; codecs="vp8"'],
      ['vp9', 'VP9', /^vp0?9/, 'video/webm; codecs="vp09.00.40.08"'],
      ['av1', 'AV1', /^av01/, 'video/mp4; codecs="av01.0.08M.08"']
    ]
  };
  const SUBTYPES = { 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3',
    'audio/aac': 'aac', 'audio/wav': 'pcm', 'audio/wave': 'pcm', 'audio/x-wav': 'pcm' };
  const familyName = (kind, id) => (CODECS[kind].find(c => c[0] === id) || [id, id.toUpperCase()])[1];

  // e.g. codecs="avc1.64, mp4a.40.2" -> h264 + aac; unknown codecs use their prefix as family.
  function familiesOf(mime) {
    if (typeof mime !== 'string') return [];
    const low = mime.toLowerCase().trim();
    const kind = low.startsWith('audio/') ? 'audio' : low.startsWith('video/') ? 'video' : '';
    if (!kind) return [];
    const list = /codecs\s*=\s*"?([^";]+)/.exec(low);
    if (!list) return SUBTYPES[low.split(';')[0].trim()] ? [{ kind, id: SUBTYPES[low.split(';')[0].trim()] }] : [];
    return list[1].split(',').map(s => s.trim()).filter(Boolean).map(raw => {
      for (const k of ['audio', 'video']) {
        const hit = CODECS[k].find(c => c[2].test(raw));
        if (hit) return { kind: k, id: hit[0] };
      }
      return { kind, id: raw.split('.')[0] };
    });
  }

  // Captured before the wraps below.
  const Source = window.MediaSource || window.ManagedMediaSource;
  const nativeType = Source && typeof Source.isTypeSupported === 'function' ? Source.isTypeSupported.bind(Source) : null;
  const nativeCan = HTMLMediaElement.prototype.canPlayType;
  let browserList = null;
  function browserPlays() {
    if (!browserList) {
      const probe = document.createElement('audio');
      browserList = {};
      for (const kind of ['audio', 'video']) {
        for (const [id, , , type] of CODECS[kind]) {
          try { browserList[id] = !!(nativeType && nativeType(type)) || nativeCan.call(probe, type) !== ''; }
          catch (_) { browserList[id] = false; }
        }
      }
    }
    return browserList;
  }

  // family -> browser said yes at least once
  const offered = { audio: new Map(), video: new Map() };
  function note(mime, yes) {
    for (const f of familiesOf(mime)) offered[f.kind].set(f.id, offered[f.kind].get(f.id) === true || !!yes);
  }
  // A codec the browser can't play is never forced, or nothing would play.
  function forceable(kind, id) {
    const known = browserPlays()[id];
    return known !== undefined ? known : offered[kind].get(id) !== false;
  }
  function refused(mime) {
    return familiesOf(mime).some(f => {
      const keep = wanted(f.kind);
      return keep !== 'auto' && f.id !== keep && forceable(f.kind, keep);
    });
  }

  for (const S of [window.MediaSource, window.ManagedMediaSource]) {
    wrap(S, 'isTypeSupported', original => function (mime) {
      const yes = original.apply(this, arguments);
      note(mime, yes);
      return yes && !refused(mime);
    });
  }
  wrap(HTMLMediaElement.prototype, 'canPlayType', original => function (mime) {
    const answer = original.apply(this, arguments);
    note(mime, answer !== '');
    return refused(mime) ? '' : answer;
  });
  wrap(window.MediaCapabilities && window.MediaCapabilities.prototype, 'decodingInfo', original => function (config) {
    const audio = config && config.audio && config.audio.contentType;
    const video = config && config.video && config.video.contentType;
    return original.apply(this, arguments).then(info => {
      note(audio, info && info.supported);
      note(video, info && info.supported);
      return refused(audio) || refused(video)
        ? { supported: false, smooth: false, powerEfficient: false, configuration: info && info.configuration } : info;
    });
  });

  /* ------------- the stream actually playing: codec, sample rate, bit depth, bit rate ------------- */

  const opened = { audio: '', video: '' };
  const kinds = new WeakMap(); // SourceBuffer -> 'audio' | 'video'
  const audioStream = { rate: 0, bits: 0, bytes: 0, seconds: 0 };
  function opening(buffer, mime) {
    const kind = typeof mime === 'string' ? mime.slice(0, 5).toLowerCase() : '';
    if (kind !== 'audio' && kind !== 'video') return;
    opened[kind] = mime;
    kinds.set(buffer, kind);
    note(mime, true);
    if (kind === 'audio') Object.assign(audioStream, { rate: 0, bits: 0, bytes: 0, seconds: 0, id: '' });
  }
  for (const S of [window.MediaSource, window.ManagedMediaSource]) {
    const proto = S && S.prototype;
    if (!proto || !Object.prototype.hasOwnProperty.call(proto, 'addSourceBuffer')) continue;
    wrap(proto, 'addSourceBuffer', original => function (mime) {
      const buffer = original.apply(this, arguments);
      opening(buffer, mime);
      return buffer;
    });
  }

  // Sample rate/bit depth from the header segment; only FLAC, ALAC and PCM have a real bit depth.
  const boxTag = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
  const be32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  const findBox = (b, name, from, to) => {
    for (let i = from; i + 4 <= to; i++) if (b[i] === name.charCodeAt(0) && boxTag(b, i) === name) return i;
    return -1;
  };
  function readFormat(data, into = audioStream) {
    const b = data instanceof ArrayBuffer ? new Uint8Array(data)
      : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null;
    if (!b || b.length < 8) return;
    const end = Math.min(b.length, 65536);
    if (boxTag(b, 0) === 'fLaC' && b.length >= 22) { // a plain FLAC file: STREAMINFO comes first
      into.rate = (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
      into.bits = (((b[20] & 1) << 4) | (b[21] >> 4)) + 1;
      into.id = 'flac';
      return true;
    }
    if (boxTag(b, 0) === 'RIFF' && boxTag(b, 8) === 'WAVE' && boxTag(b, 12) === 'fmt ' && b.length >= 36) { // WAV
      into.rate = b[24] | (b[25] << 8) | (b[26] << 16) | (b[27] << 24);
      into.bits = b[34] | (b[35] << 8);
      into.id = 'pcm';
      return true;
    }
    { // MP3: skip any ID3 tag, read the first frame header
      let i = boxTag(b, 0).startsWith('ID3') && b.length > 10
        ? 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | (b[9] & 127)) : 0;
      if (i + 4 <= b.length && b[i] === 0xff && (b[i + 1] & 0xe6) === 0xe2) {
        const rates = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] }[(b[i + 1] >> 3) & 3];
        const rate = rates && rates[(b[i + 2] >> 2) & 3];
        if (rate) { into.rate = rate; into.bits = 0; into.id = 'mp3'; return true; }
      }
    }
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) { // WebM
      for (let i = 0; i < end - 12; i++) {
        if (b[i] !== 0xe1) continue; // Audio element
        for (let j = i + 2; j < Math.min(end - 10, i + 48); j++) {
          if (b[j] !== 0xb5 || (b[j + 1] !== 0x88 && b[j + 1] !== 0x84)) continue;
          const v = new DataView(b.buffer, b.byteOffset + j + 2, 8);
          const rate = Math.round(b[j + 1] === 0x88 ? v.getFloat64(0) : v.getFloat32(0));
          if (rate < 8000 || rate > 768000) continue;
          into.rate = rate;
          for (let k = i + 2; k < Math.min(end - 3, i + 48); k++) {
            if (b[k] === 0x62 && b[k + 1] === 0x64 && b[k + 2] === 0x81) into.bits = b[k + 3];
          }
          return true;
        }
      }
      return;
    }
    if (!/^(ftyp|moov)$/.test(boxTag(b, 4))) return; // MP4 header segments only
    const s = findBox(b, 'stsd', 0, end);
    if (s < 0 || s + 48 > end) return;
    const e = s + 12; // the first sample entry
    if (!/^(mp4a|fLaC|alac|Opus|ec-3|ac-3|ac-4|ipcm|fpcm|enca)$/.test(boxTag(b, e + 4))) return;
    const stop = Math.min(end, e + be32(b, e));
    let rate = be32(b, e + 32) >>> 16;
    let bits = /^(ipcm|fpcm)$/.test(boxTag(b, e + 4)) ? b[e + 27] : 0;
    const flac = findBox(b, 'dfLa', e + 36, stop);
    const alac = findBox(b, 'alac', e + 36, stop);
    if (flac > 0 && flac + 26 <= stop) { // STREAMINFO starts 12 bytes in
      const x = flac + 12;
      rate = (b[x + 10] << 12) | (b[x + 11] << 4) | (b[x + 12] >> 4);
      bits = (((b[x + 12] & 1) << 4) | (b[x + 13] >> 4)) + 1;
    } else if (alac > 0 && alac + 32 <= stop) {
      bits = b[alac + 13];
      rate = be32(b, alac + 28);
    }
    into.rate = rate;
    into.bits = bits;
    const frma = findBox(b, 'frma', e + 36, stop); // encrypted: real format named here
    const entry = boxTag(b, e + 4) === 'enca' && frma > 0 ? boxTag(b, frma + 4) : boxTag(b, e + 4);
    into.id = (familiesOf('audio/mp4; codecs="' + entry.toLowerCase() + '"')[0] || {}).id;
    return true;
  }

  // A SourceBuffer's buffered ranges as [start, end] pairs; null if it can't be read (gone).
  function rangesOf(buffer) {
    try {
      const r = buffer.buffered;
      const pairs = [];
      for (let i = 0; i < r.length; i++) pairs.push([r.start(i), r.end(i)]);
      return pairs;
    } catch (_) { return null; }
  }
  // Bit rate: segment bytes over seconds added.
  function bufferedSeconds(buffer) {
    let total = 0;
    for (const [start, end] of rangesOf(buffer) || []) total += end - start;
    return total;
  }
  function measure(buffer, data) {
    const bytes = data && data.byteLength;
    if (!bytes) return;
    const before = bufferedSeconds(buffer);
    buffer.addEventListener('updateend', () => {
      const added = bufferedSeconds(buffer) - before;
      if (added > 0.2 && added < 600) { audioStream.bytes += bytes; audioStream.seconds += added; }
    }, { once: true });
  }
  for (const S of [window.SourceBuffer, window.ManagedSourceBuffer]) {
    const proto = S && S.prototype;
    if (!proto) continue;
    if (Object.prototype.hasOwnProperty.call(proto, 'changeType')) {
      wrap(proto, 'changeType', original => function (mime) {
        opening(this, mime);
        return original.apply(this, arguments);
      });
    }
    if (Object.prototype.hasOwnProperty.call(proto, 'appendBuffer')) {
      wrap(proto, 'appendBuffer', original => function (data) {
        const kind = kinds.get(this);
        try {
          if (kind !== 'video' && readFormat(data)) kinds.set(this, 'audio');
          if (kinds.get(this) === 'audio') measure(this, data);
        } catch (_) { /* never get in the player's way */ }
        return original.apply(this, arguments);
      });
    }
  }

  function readUrl(url, range, info, then) {
    return fetch(url, { headers: { Range: range || 'bytes=0-65535' } }).then(r => {
      if (!r.ok) return;
      return r.arrayBuffer().then(data => then(data, r));
    }).catch(() => (BCBITS.test(url) ? readViaExtension(url, then) : null)); // else refused
  }
  // Safari can't add the CORS header (cors.json), so the background script fetches Bandcamp's first 64 KB.
  const BCBITS = /^https:\/\/[^/]+\.bcbits\.com\//;
  function readViaExtension(url, then, range, fail) {
    const id = 'yta-head-' + Math.random().toString(36).slice(2);
    document.addEventListener(id, event => {
      try {
        const reply = JSON.parse(event.detail);
        if (!reply || !reply.b64) { if (fail) fail(); return; }
        const data = Uint8Array.from(atob(reply.b64), c => c.charCodeAt(0)).buffer;
        then(data, { headers: { get: name => (/content-range/i.test(name) ? reply.range : null) } });
      } catch (_) { if (fail) fail(); } // nothing readable
    }, { once: true });
    document.dispatchEvent(new CustomEvent('yta-head', { detail: JSON.stringify({ id, url, range }) }));
  }
  // The whole file, 1 MB at a time (200 MB at most), for Bandcamp's local copy below.
  function readWholeViaExtension(url) {
    const CHUNK = 1 << 20, parts = [];
    const next = from => new Promise((resolve, reject) => readViaExtension(url, (data, r) => resolve({ data, r }),
      'bytes=' + from + '-' + (from + CHUNK - 1), () => reject(new Error('refused')))).then(({ data, r }) => {
      parts.push(data);
      const total = Number((/\/(\d+)$/.exec(r.headers.get('content-range') || '') || [])[1]) || 0;
      const end = from + data.byteLength;
      return data.byteLength && end < total && parts.length < 200 ? next(end) : parts;
    });
    return next(0);
  }

  // HLS: the playing version is nearest the measured bit rate; its EXT-X-MAP header gives rate and depth.
  const attrs = line => Object.fromEntries([...line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)]
    .map(m => [m[1], m[2].replace(/"/g, '')]));
  const audioIdIn = codecs => (familiesOf('audio/mp4; codecs="' + codecs + '"').find(f => f.kind === 'audio') || {}).id || '';
  function readPlaylist(text, base, info) {
    const lines = text.split(/\r?\n/);
    const renditions = lines.filter(l => l.startsWith('#EXT-X-MEDIA:')).map(attrs).filter(a => a.TYPE === 'AUDIO' && a.URI);
    const variants = [];
    lines.forEach((line, i) => {
      if (!line.startsWith('#EXT-X-STREAM-INF:')) return;
      const a = attrs(line);
      const rendition = renditions.find(r => r['GROUP-ID'] === a.AUDIO);
      try {
        variants.push({ id: audioIdIn(a.CODECS || ''), bps: Number(a['AVERAGE-BANDWIDTH'] || a.BANDWIDTH) || 0,
          uri: new URL(rendition ? rendition.URI : lines[i + 1], base).href });
      } catch (_) { /* a line this can't read */ }
    });
    if (variants.length) {
      info.variants = variants;
      const ids = new Set(variants.map(v => v.id));
      if (ids.size === 1) info.id = variants[0].id; // all versions same codec
      return;
    }
    const map = /#EXT-X-MAP:(.*)/.exec(text); // media playlist: read its header segment
    if (!map) return;
    const a = attrs(map[1]);
    const range = /^(\d+)(?:@(\d+))?$/.exec(a.BYTERANGE || '');
    const from = range ? Number(range[2] || 0) : 0;
    readUrl(new URL(a.URI, base).href, range ? 'bytes=' + from + '-' + (from + Number(range[1]) - 1) : '', info,
      data => readFormat(data, info));
  }
  function pickVariant(info, kbps) {
    if (!info.variants || info.picked || !kbps) return;
    const v = info.variants.reduce((a, b) => (Math.abs(b.bps / 1000 - kbps) < Math.abs(a.bps / 1000 - kbps) ? b : a));
    info.picked = v;
    if (v.id) info.id = v.id;
    readUrl(v.uri, 'bytes=0-262143', info, data => readPlaylist(new TextDecoder().decode(data), v.uri, info));
  }

  // A player that plays a plain file or HLS (no MediaSource): fetch its start once; if refused, the extension names the codec.
  const EXT = { flac: 'flac', mp3: 'mp3', m4a: 'aac', mp4: 'aac', aac: 'aac', opus: 'opus', ogg: 'vorbis', wav: 'pcm' };
  const files = new Map(); // src -> { id, rate, bits, total, variants, picked }
  // Bandcamp's local copy (below) is read as the file it stands for.
  const playingSrc = media => {
    const copy = media && copies.get(media);
    return copy && copy.blob && media.currentSrc === copy.blob ? copy.url : media && media.currentSrc;
  };
  function plainFile(media) {
    const src = playingSrc(media);
    if (!src || !/^https?:/.test(src)) return null;
    if (files.has(src)) return files.get(src);
    if (files.size > 50) files.clear();
    const ext = /\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(src.split('?')[0]);
    const info = { id: (ext && EXT[ext[1].toLowerCase()]) || (/\/mp3-\d+\//.test(src) ? 'mp3' : ''), rate: 0, bits: 0, total: 0 }; // Bandcamp: /stream/…/mp3-128/…
    files.set(src, info);
    readUrl(src, '', info, (data, r) => {
      if (readFormat(data, info)) {
        info.total = Number((/\/(\d+)$/.exec(r.headers.get('content-range') || '') || [])[1]) || 0;
        return;
      }
      const text = new TextDecoder().decode(data);
      if (text.startsWith('#EXTM3U')) readPlaylist(text, src, info);
    });
    return info;
  }

  // Bit rate from decoded bytes, when segments are unseen.
  const decoded = new WeakMap(); // media -> [bytes, playback seconds] at the first look
  function decodedKbps(media) {
    const bytes = media && media.webkitAudioDecodedByteCount;
    if (!bytes) return 0;
    const t = media.currentTime;
    const first = decoded.get(media);
    if (!first || t < first[1] || bytes < first[0]) { decoded.set(media, [bytes, t]); return 0; }
    return t - first[1] > 2 ? (bytes - first[0]) * 8 / (t - first[1]) / 1000 : 0;
  }

  function codecStatus(media) {
    const file = opened.audio ? null : plainFile(media);
    const idOf = (mime, kind) => (familiesOf(mime).find(f => f.kind === kind) || {}).id || '';
    const plays = browserPlays();
    const choices = kind => {
      const ids = new Set([...CODECS[kind].map(c => c[0]).filter(id => plays[id]), ...offered[kind].keys()]);
      return [...ids].map(id => ({
        id, name: familyName(kind, id), site: offered[kind].has(id),
        browser: plays[id] !== undefined ? plays[id] : offered[kind].get(id) === true
      })).sort((a, b) => b.site - a.site);
    };
    const seconds = media && isFinite(media.duration) ? media.duration : 0;
    const kbps = (file ? (file.total && seconds > 1 ? file.total * 8 / seconds / 1000 : 0)
      : (audioStream.seconds > 1 ? audioStream.bytes * 8 / audioStream.seconds / 1000 : 0)) || decodedKbps(media);
    if (file) pickVariant(file, kbps);
  // Where the format was read from, so unreadable sites stand out.
    const handle = media && media.srcObject && /MediaSourceHandle/.test(String(media.srcObject.constructor && media.srcObject.constructor.name));
    const how = opened.audio ? 'stream' : file ? (file.variants || file.picked ? 'hls' : 'file')
      : handle || (media && /^blob:/.test(playingSrc(media) || '')) ? 'hidden' : '';
    let audioId = file ? file.id : idOf(opened.audio, 'audio');
  // Nothing readable: guess the codec if only one is possible.
    let likely = false;
    if (!audioId && (how === 'hidden' || how === 'file' || how === 'hls')) {
      const yes = [...offered.audio].filter(([, ok]) => ok).map(([id]) => id);
      const forced = wanted('audio');
      audioId = forced !== 'auto' && yes.includes(forced) ? forced : yes.length === 1 ? yes[0] : '';
      likely = !!audioId;
    }
    const videoId = idOf(opened.video, 'video');
    const from = file || audioStream;
    return {
      audio: opened.audio, video: opened.video, audioId, videoId, how, likely,
      audioName: audioId ? familyName('audio', audioId) : '',
      audioRate: from.rate,
      audioBits: /^(flac|alac|pcm)$/.test(audioId) ? from.bits : 0, // lossy codecs have no bit depth
      audioKbps: Math.round(kbps),
      choices: { audio: choices('audio'), video: choices('video') }
    };
  }

  /* ------------- true volume: the slider decides, not the loudness data ------------- */

  // YouTube writes slider x loudness to volume and reads that back; the slider level is stored.

  const mediaProto = HTMLMediaElement.prototype;
  const nativeVolume = Object.getOwnPropertyDescriptor(mediaProto, 'volume');
  const patchable = !!(nativeVolume && nativeVolume.get && nativeVolume.set && nativeVolume.configurable);
  const nativeGet = el => nativeVolume.get.call(el);
  const nativeSet = (el, value) => nativeVolume.set.call(el, value);
  // Experimental paths silence the element and play its sound (at its level) in BAE; rawGet/rawSet hide this.
  const silenced = new WeakMap();  // element -> level it would play at
  const levelNode = new WeakMap(); // element -> gain node carrying it
  const rawGet = el => (silenced.has(el) ? silenced.get(el) : nativeGet(el));
  function rawSet(el, value) {
    if (silenced.has(el)) {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0 && n <= 1) {
        silenced.set(el, n);
        carryLevel(el);
        recap(el);
        return;
      }
    }
    nativeSet(el, value); // also raises the browser's own errors
    recap(el);
  }

  const requested = new WeakMap();   // element -> value YouTube last wrote
  const listening = new WeakSet();   // players we already subscribed to
  const settling = new WeakSet();    // elements with a level re-check pending
  const PLAYER = '#movie_player, #shorts-player, .html5-video-player, ytmusic-player';
  const unit = n => Math.min(1, Math.max(0, n));
  const mediaIn = scope => Array.from(scope.querySelectorAll('video, audio'));

  function subscribe(player) {
    if (listening.has(player)) return;
    listening.add(player);
    try {
      player.addEventListener('onVolumeChange', () => mediaIn(player).forEach(el => apply(el)));
    } catch (_) { /* not an API player */ }
  }

  // Slider level 0..1, or null if not a ready YouTube player.
  function sliderLevel(el) {
    const player = el && typeof el.closest === 'function' ? el.closest(PLAYER) : null;
    if (!player) return null;
    if (typeof player.getVolume === 'function') {
      try {
        const n = player.getVolume();
        if (Number.isFinite(n)) {
          subscribe(player);
          return unit(n / 100);
        }
      } catch (_) { /* fall through to the slider */ }
    }
    const slider = player.querySelector('.ytp-volume-panel[aria-valuenow]');
    const n = slider ? parseFloat(slider.getAttribute('aria-valuenow')) : NaN;
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n / 100 : null;
  }

  // Full level either way: bypass attenuation keeps effects and speed; Purist turns everything off.
  const managing = () => settings.trueVolume || settings.unity;

  function targetLevel(el) {
    return managing() ? 1 : null;
  }

  function apply(el, target) {
    if (!patchable || !managing() || !requested.has(el)) return;
    // Zero means mute or a fade to silence. Never override that.
    const level = requested.get(el) === 0 ? 0 : (target === undefined ? targetLevel(el) : target);
    if (level === null) {
      release(el); // hand volume back
      return;
    }
    if (Math.abs(rawGet(el) - level) > 0.001) rawSet(el, level);
  }

  function takeOver(el) {
    if (!requested.has(el)) {
      if (targetLevel(el) === null) return;
      requested.set(el, rawGet(el));
    }
    apply(el);
  }

  // Stop managing; restore YouTube's value.
  function release(el) {
    if (!requested.has(el)) return;
    const value = requested.get(el);
    requested.delete(el);
    rawSet(el, unit(value));
  }

  if (patchable) {
    Object.defineProperty(mediaProto, 'volume', {
      configurable: true,
      enumerable: nativeVolume.enumerable,
      get() {
        return managing() && requested.has(this) ? requested.get(this) : rawGet(this);
      },
      set(value) {
        const n = Number(value);
        const level = managing() && this instanceof HTMLMediaElement &&
          Number.isFinite(n) && n >= 0 && n <= 1 ? targetLevel(this) : null;
        if (level === null) {
          requested.delete(this);
          rawSet(this, value);            // also raises the browser's own errors
          return;
        }
        requested.set(this, n);
        apply(this, level);
        // One follow-up check covers a burst of writes (a fade).
        if (!settling.has(this)) {
          settling.add(this);
          setTimeout(() => {
            settling.delete(this);
            apply(this);
          }, 10);
        }
      }
    });

    for (const type of ['playing', 'loadeddata']) {
      document.addEventListener(type, event => {
        if (managing() && event.target instanceof HTMLMediaElement) takeOver(event.target);
      }, true);
    }
  }

  /* ----------------------- talking to bridge.js ----------------------- */

  // The element being heard; muted ones count only if nothing else plays.
  let lastCurrent = null;
  function currentMedia() {
    const last = lastCurrent;
    if (last && !last.paused && !last.muted && (last.isConnected || known.has(last))) return last;
    const all = everyMedia();
    lastCurrent = all.find(m => !m.paused && !m.muted) || all.find(m => !m.paused) ||
      all.find(m => requested.has(m)) || all[0] || null;
    return lastCurrent;
  }

  // Lyte's codec picks count too.
  document.addEventListener('lyte-settings', () => {
    settings.audioCodec = mergedCodec('yta-audio', 'lyte-audio');
    settings.videoCodec = mergedCodec('yta-video', 'lyte-video');
  });
  document.addEventListener('yta-settings', () => {
    const speedBefore = effSpeed();
    settings.audioCodec = mergedCodec('yta-audio', 'lyte-audio');
    settings.videoCodec = mergedCodec('yta-video', 'lyte-video');
    settings.showCodec = readSwitch('yta-showcodec');
    settings.showAttenuation = readSwitch('yta-showatten');
    settings.showSpeed = readSwitch('yta-showspeed');
    settings.showBuffer = readOff('yta-showbuf');
    const wasManaging = managing();
    settings.trueVolume = readOff('yta-truevol');
    settings.unity = readOff('yta-unity');
    const all = everyMedia(); // one page search serves all below
    if (patchable) {
      if (managing()) all.forEach(el => takeOver(el));
      else if (wasManaging) all.forEach(el => release(el));
    }
    settings.speed = readNumber('yta-speed', 1);
    const speedChanged = effSpeed() !== speedBefore;
    settings.pitchCorrection = readSwitch('yta-pitch');
    settings.output = readText('yta-output');
    settings.pad = readPad();
    settings.crossfeed = readFeed();
    settings.feedCustom = readFeedCustom();
    settings.conv = readConv();
    settings.tube = readTube();
    settings.sat = readSat();
    settings.order = readOrder();
    settings.beef = readBeef();
    settings.beefDb = readBeefDb();
    settings.guard = readGuard();
    for (const media of all) {
      applySpeed(media, speedChanged);
      route(media);
      if (!media.muted) applyPad(media);
      restPath(media);
      if (rebuilds.has(media)) pump(rebuilds.get(media));
    }
    refreshBadge();
  });

  document.addEventListener('yta-query', () => {
    const el = rootEl();
    if (!el) return;
    markAlive();
    const status = {
      site: SITE,
      lyte: lyteHere(),
      lyteAudio: lytePick('lyte-audio'),
      lyteVideo: lytePick('lyte-video'),
      audioCodec: settings.audioCodec,
      videoCodec: settings.videoCodec,
      trueVolume: settings.trueVolume,
      canPatch: patchable,
      ...codecStatus(currentMedia())
    };
    const media = currentMedia();
    if (media) {
      const now = levels(media);
      status.real = now.real;
      status.asked = now.youtube;
      status.user = now.user;
      status.muted = media.muted;
      status.unity = settings.unity;
      status.pad = settings.pad;
      status.guardMode = settings.guard;
      status.padApplied = Math.round(appliedPad(media) * 10) / 10;
      status.beefRoom = beefRoomDb();
      status.crossfeed = settings.crossfeed;
      status.convOn = effConv();
      status.tubeReady = !!(padded.has(media) && padded.get(media).shaper);
      status.satReady = !!(padded.has(media) && padded.get(media).satShapers);
      status.convReady = !!(padded.has(media) && padded.get(media).convolver);
      status.order = settings.order.join(',');
      status.beef = settings.beef;
      status.beefDb = settings.beefDb;
      status.guard = effGuard() && padded.has(media) && padded.get(media).guarded;
      status.guardDb = Math.round(guardDb(media) * 10) / 10;
      status.padOn = padded.has(media);
      status.padState = engine ? engine.state : '';
      status.padCan = !!AudioEngine;
      status.path = audioPath;
      status.pathFigures = pathFigures(media);
      status.buffer = Math.round(bufferAhead(media) * 10) / 10;
      listen(media);
      status.padDeaf = deaf(media);
      status.padHeard = !!(padded.has(media) && padded.get(media).heard);
      // dB each stage removes (crossfeed: its loss on hard-panned sound; centred is untouched).
      if (padded.has(media) && !deaf(media)) {
        const feed = effFeed();
        status.stages = {
          pad: appliedPad(media),
          beef: effBeef() === 'off' ? 0 : -beefRoomDb(),
          feed: feed === 'off' ? 0 : -20 * Math.log10(1 + Math.pow(10, -feedDbOf(feed) / 20)),
          guard: -guardDb(media)
        };
      }
      status.padError = engineError;
      status.padMisses = glideMisses;
      status.padFade = stepped ? 'stepped' : 'scheduled';
      status.padWaiting = waiting.has(media);
      status.rate = media.playbackRate;
      status.pitch = pitchOf(media);
      status.sink = media.sinkId || '';
    }
    el.setAttribute('data-yta-status', JSON.stringify(status));
  });

  /* ----------------------- speed, with or without pitch correction ----------------------- */

  const PITCH_PROPS = ['preservesPitch', 'webkitPreservesPitch', 'mozPreservesPitch'];

  // true: pitch held when speed changes; false: pitch follows speed, like tape; null: no control.
  function pitchOf(media) {
    for (const prop of PITCH_PROPS) if (prop in media) return !!media[prop];
    return null;
  }

  // At most 20 corrections a second, to avoid a tug-of-war with the player.
  let rateWindow = 0;
  let rateWrites = 0;

  // Purist: 1x, browser-default pitch.
  const effSpeed = () => (settings.unity ? 1 : settings.speed);

  // At 1x leave the player's own speed alone, unless `force`.
  function applySpeed(media, force) {
    try {
      const keepPitch = settings.unity ? true : settings.pitchCorrection;
      for (const prop of PITCH_PROPS) {
        if (prop in media && media[prop] !== keepPitch) media[prop] = keepPitch;
      }
      if (effSpeed() === 1 && !force) return;
      if (Math.abs(media.playbackRate - effSpeed()) < 0.001) return;
      const now = Date.now();
      if (now - rateWindow > 1000) { rateWindow = now; rateWrites = 0; }
      // Only automatic corrections are rate-limited.
      if (!force && ++rateWrites > 20) return;
      media.playbackRate = effSpeed();
    } catch (_) { /* this element can't be adjusted */ }
  }

  // Replace the site's playbackRate writes while a speed is set, so the player can't reset it.
  const nativeRate = Object.getOwnPropertyDescriptor(mediaProto, 'playbackRate');
  if (nativeRate && nativeRate.get && nativeRate.set && nativeRate.configurable) {
    Object.defineProperty(mediaProto, 'playbackRate', {
      configurable: true,
      enumerable: nativeRate.enumerable,
      get: nativeRate.get,
      set(value) {
        const ours = effSpeed() !== 1 && this instanceof HTMLMediaElement;
        nativeRate.set.call(this, ours ? effSpeed() : value);
      }
    });
  }

  /* ----------------------------- audio output device ----------------------------- */

  // '' = system output; fails quietly. Once the engine has the sound it is routed too.
  function route(media) {
    for (const node of [media, engine]) {
      try {
        if (!node || typeof node.setSinkId !== 'function') continue;
        if ((typeof node.sinkId === 'string' ? node.sinkId : '') === settings.output) continue;
        const done = node.setSinkId(settings.output);
        if (done && typeof done.catch === 'function') done.catch(() => {});
      } catch (_) { /* stay on the current output */ }
    }
  }

  /* --------------------- every media element, attached or not --------------------- */

  // Some players (Spotify) keep media out of the document; note anything that plays.
  const known = new Set();
  let badgeTimer = 0; // the on-player readout's 1 s refresh, started by follow(): none where there is no media

  function everyMedia() {
    const all = new Set(mediaIn(document));
    for (const media of known) all.add(media);
    return Array.from(all);
  }

  function register(media) {
    if (known.has(media)) return;
    known.add(media);
    for (const type of ['playing', 'loadeddata', 'ratechange']) media.addEventListener(type, () => follow(media));
    follow(media);
    if (patchable && managing()) takeOver(media);
  }
  function follow(media) {
    if (!badgeTimer) badgeTimer = setInterval(refreshBadge, 1000); // first, so an error below can't stop it
    applySpeed(media, false);
    route(media);
  }

  // bcbits.com (Bandcamp) blocks cross-origin reads, so the engine would hear silence. cors.json adds the
  // header; if loading fails (permission declined, or Safari, which can't change headers) reload normally
  // and stop asking in this tab: playing beats effects. Use the current src: Bandcamp retries with a fresh URL.
  const srcProp = Object.getOwnPropertyDescriptor(mediaProto, 'src');
  let corsBroken = false;
  try { corsBroken = sessionStorage.getItem('bae-nocors') === '1'; } catch (_) { /* storage off */ }
  if (srcProp && srcProp.set && srcProp.configurable) {
    Object.defineProperty(mediaProto, 'src', { ...srcProp, set(value) {
      if (!corsBroken && this.crossOrigin === null && /^https:\/\/[^/]+\.bcbits\.com\//.test(String(value))) {
        this.crossOrigin = 'anonymous';
        this.addEventListener('error', () => {
          if (this.crossOrigin !== 'anonymous') return;
          corsBroken = true;
          try { sessionStorage.setItem('bae-nocors', '1'); } catch (_) { /* storage off */ }
          const current = srcProp.get.call(this);
          this.removeAttribute('crossorigin');
          srcProp.set.call(this, current);
          this.play().catch(() => {});
          playCopy(this, current);
        }, { once: true });
      }
      dropCopy(this);
      srcProp.set.call(this, value);
      if (corsBroken && BCBITS.test(String(value))) playCopy(this, String(value));
    }, get() {
      const copy = copies.get(this), src = srcProp.get.call(this);
      return copy && copy.blob && src === copy.blob ? copy.url : src; // Bandcamp still sees its own URL
    } });
  }

  // Safari can't add that header (WebKit bug 263818), so there BAE fetches the track itself, through
  // background.js (bcbits.com doesn't refuse the extension), and plays a local copy, which Web Audio hears.
  // Only while an effect wants the sound: until the copy is ready the track plays as Bandcamp sent it,
  // then it carries on from the same moment.
  const copies = new WeakMap(); // element -> { url: the bcbits URL it stands for, blob: its local copy's URL }
  function playCopy(media, url) {
    if (!srcProp || !wantsEngine() || (copies.get(media) && copies.get(media).url === url)) return;
    const job = { url, blob: '' };
    copies.set(media, job);
    readWholeViaExtension(url).then(parts => {
      if (copies.get(media) !== job || srcProp.get.call(media) !== url) return; // moved on to another track
      const at = media.currentTime, playing = !media.paused, rate = media.playbackRate;
      job.blob = URL.createObjectURL(new Blob(parts, { type: 'audio/mpeg' }));
      media.removeAttribute('crossorigin');
      srcProp.set.call(media, job.blob);
      media.addEventListener('loadedmetadata', () => {
        try { media.currentTime = at; media.playbackRate = rate; } catch (_) { /* starts from the top */ }
        if (playing) media.play().catch(() => {});
      }, { once: true });
    }).catch(() => { if (copies.get(media) === job) copies.delete(media); }); // plays as Bandcamp sent it
  }
  function dropCopy(media) {
    const copy = copies.get(media);
    if (!copy) return;
    copies.delete(media);
    if (copy.blob) URL.revokeObjectURL(copy.blob);
  }

  wrap(mediaProto, 'play', original => function () {
    try { register(this); } catch (_) { /* not a media element */ }
    return original.apply(this, arguments);
  });

  for (const type of ['playing', 'loadeddata', 'ratechange']) {
    document.addEventListener(type, event => {
      if (event.target instanceof HTMLMediaElement) follow(event.target);
    }, true);
  }

  /* ------------- experimental: padded bits and crossfeed (audio engine) ------------- */

  // Engine-only effects, set up only once asked for (then until reload):
  //   padded bits - gain above 0 dB, beyond element volume
  //   crossfeed   - each channel low-passed and slightly delayed into the other, like speakers
  //   B-Mode      - a bass shelf
  // Padded bits is never saved.
  const PAD_MAX_DB = 20;
  const FEED_CHOICES = ['light', 'medium', 'strong', 'custom', 'mono', 'resistor'];
  // Crossfed level below direct, dB.
  const FEED_DB = { light: 9.5, medium: 6, strong: 4.5 };
  const FEED_CUTOFF_HZ = 700;
  const FEED_DELAY_S = 0.00028; // roughly the extra path to the far ear

  const AudioEngine = window.AudioContext;
  let engine = null;
  const padded = new WeakMap(); // media element -> its processing chain
  const waiting = new Set();    // elements to reroute once the engine may run

  function readPad() {
    const el = rootEl();
    const db = parseFloat(el ? el.getAttribute('data-yta-pad') : '');
    return Number.isFinite(db) ? Math.min(PAD_MAX_DB, Math.max(-PAD_MAX_DB, db)) : 0; // gain either way, to reach 0 dB
  }
  // Clamp; missing or junk -> fallback.
  const clampNum = (text, lo, hi, fallback) => {
    const n = Number(text);
    return text !== '' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  };
  const readFeedCustom = () => ({
    db: clampNum(readText('yta-feeddb'), 1, 15, 6),
    hz: clampNum(readText('yta-feedhz'), 300, 2000, FEED_CUTOFF_HZ),
    us: clampNum(readText('yta-feedus'), 100, 700, FEED_DELAY_S * 1e6),
    res: clampNum(readText('yta-feedres'), 0, 6, 6), // Resistor: log10 of the ohms between left and right
    src: clampNum(readText('yta-feedsrc'), -1, 3, 0) //   and of the source's output impedance
  });
  // Mono: (L+R)/2. Resistor: an L-R resistor passes src/(res+src); neither filters nor delays.
  const feedDbOf = feed => (feed === 'custom' ? settings.feedCustom.db : feed === 'mono' ? 0
    : feed === 'resistor' ? 20 * Math.log10(1 + Math.pow(10, settings.feedCustom.res - settings.feedCustom.src)) : FEED_DB[feed]);
  const feedFlat = feed => feed === 'mono' || feed === 'resistor';

  // Convolution with the user's impulse response (WAV):
  //   mix: wet share; trim: wet dB; delay: wet delay, s (reverbs); length: share used (cut faded);
  //   channels: as file, one side to both, or swapped; norm: browser's level matching
  const readConv = () => ({
    on: readText('yta-conv') === '1',
    mix: clampNum(readText('yta-convmix'), 0, 100, 100) / 100,
    trim: clampNum(readText('yta-convtrim'), -24, 12, 0),
    delay: clampNum(readText('yta-convdelay'), 0, 50, 0) / 1000,
    length: clampNum(readText('yta-convlen'), 10, 100, 100) / 100,
    channels: readChoice('yta-convch', ['left', 'right', 'swap']),
    norm: readText('yta-convnorm') !== '0'
  });
  // Tube: a measured 300B curve (tube.js) in a WaveShaperNode. Drive is gain in, removed after, so only
  // harmonics change (mostly 2nd; odd ones past grid 0 V). Input scaled by 1/span. Mix blends with a
  // straight line inside the curve: the 4x shaper runs a few ms late, so a dry path would comb.
  let tubeCurves = null; // name -> 4097 points over grid -tubeSpan..tubeSpan
  let tubeSpan = 1;
  document.addEventListener('yta-tube-curves', event => {
    try {
      const got = JSON.parse(event.detail);
      tubeCurves = got.curves;
      tubeSpan = got.span > 0 ? got.span : 1;
    } catch (_) { tubeCurves = null; }
    retuneAll();
  });
  let satCurves = null; // Saturator's three curves from bridge.js, bass, mid and treble (harmonics.js)
  let satStamp = 0;      // bumps per new set so the shapers redraw
  document.addEventListener('yta-sat-curves', event => {
    try {
      const got = JSON.parse(event.detail);
      satCurves = Array.isArray(got.bands) && got.bands.length === 3 ? got.bands : null;
    } catch (_) { satCurves = null; }
    satStamp++;
    retuneAll();
  });
  const curveOf = name => tubeCurves && tubeCurves[name];
  const readXo = () => { // Saturator's crossovers, Hz; as harmonics.js's parseXo
    const [lo, hi] = readText('yta-satxo').split(',').map(Number);
    return lo >= 60 && lo <= 1000 && hi >= 1000 && hi <= 10000 && hi >= 2 * lo ? [lo, hi] : [250, 2500];
  };
  document.dispatchEvent(new Event('yta-tube-query'));
  const readTube = () => ({
    curve: /^[a-z0-9]{2,8}$/.test(readText('yta-tube')) ? readText('yta-tube') : 'auto', // any tube in tube.js
    drive: clampNum(readText('yta-tubedrive'), 0, 12, 0), // past +5 dB the odd harmonics take over: up to +12 for those who want it
    mix: clampNum(readText('yta-tubemix'), 0, 100, 100) / 100
  });
  const readSat = () => ({
    on: readOff('yta-saton'),
    mode: readChoice('yta-satmode', ['stereo', 'mid', 'side'], 'stereo'), // what goes through the bands
    xo: readXo()
  });
  const STAGES = ['beef', 'tube', 'sat', 'feed', 'conv', 'pad', 'guard'];
  const readOrder = () => {
    const list = readText('yta-order').split(',');
    return list.length === STAGES.length && STAGES.every(stage => list.includes(stage)) ? list : STAGES.slice();
  };
  settings.feedCustom = readFeedCustom();
  settings.conv = readConv();
  settings.tube = readTube();
  settings.sat = readSat();
  settings.order = readOrder();

  // IR arrives as base64 WAV; decoded once an engine exists.
  let irBytes = null;   // the WAV as sent
  let irDecoded = null; // its AudioBuffer, at the engine's rate
  let irDecoding = false;
  let irStamp = 0;      // bumps with each new response, so chains rebuild
  document.addEventListener('yta-ir', event => {
    const b64 = typeof event.detail === 'string' ? event.detail : '';
    try { irBytes = b64 ? Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer : null; } catch (_) { irBytes = null; }
    irDecoded = null;
    irStamp++;
    retuneAll();
  });
  document.dispatchEvent(new Event('yta-ir-query')); // in case bridge.js sent it before this listened
  function needIr() {
    if (!irBytes || irDecoded || irDecoding || !engine) return;
    irDecoding = true;
    const stamp = irStamp;
    Promise.resolve(engine.decodeAudioData(irBytes.slice(0)))
      .then(buffer => { if (stamp === irStamp) irDecoded = buffer; }, error => noteError('impulse response', error))
      .then(() => { irDecoding = false; retuneAll(); });
  }
  function shapedIr() {
    const src = irDecoded;
    const conv = settings.conv;
    const length = Math.max(1, Math.round(src.length * conv.length));
    const pick = ch => src.getChannelData(Math.min(ch, src.numberOfChannels - 1));
    const two = src.numberOfChannels > 1;
    const chans = conv.channels === 'left' ? [pick(0)] : conv.channels === 'right' ? [pick(1)]
      : conv.channels === 'swap' && two ? [pick(1), pick(0)] : Array.from({ length: Math.min(2, src.numberOfChannels) }, (_, i) => pick(i));
    const out = engine.createBuffer(chans.length, length, src.sampleRate);
    const fade = length < src.length ? Math.min(length, Math.round(src.sampleRate * 0.005)) : 0; // 5 ms
    chans.forEach((data, i) => {
      const d = out.getChannelData(i);
      d.set(data.subarray(0, length));
      for (let k = 0; k < fade; k++) d[length - 1 - k] *= k / fade;
    });
    return out;
  }
  function retuneAll() {
    for (const media of everyMedia()) if (!media.muted) applyPad(media);
  }

  settings.pad = 0;
  const readFeed = () => readChoice('yta-xfeed', FEED_CHOICES, 'off');
  settings.crossfeed = readFeed();

  // B-Mode: a gentle bass shelf like high-end headphone amps' bass correction. The setting is the frequency
  // where the lift reaches 12 dB (a bit more below). Lower is milder. Custom: -12 to +12 dB.
  // Extra lift past the named amount, further down.
  const BEEF_OVER_DB = 2;
  // Whole Hz 5-500.
  const readBeef = () => {
    const hz = Number(readText('yta-beef'));
    return Number.isInteger(hz) && hz >= 5 && hz <= 500 ? String(hz) : 'off';
  };
  const readBeefDb = () => {
    const db = Number(readText('yta-beefdb') || 12);
    return Number.isInteger(db) && db >= -12 && db <= 12 ? db : 12;
  };
  settings.beef = readBeef();
  settings.beefDb = readBeefDb();

  // Peak guard: an output limiter keeping gain peaks under full scale; in the path only while needed.
  const GUARD_RATIO = 20;        // the steepest the browser's compressor goes
  const GUARD_CEILING_DB = -0.3; // where the loudest possible peak should land
  const SOFT_CLIP = (() => { // straight to -1.5 dB, then bends towards GUARD_CEILING_DB; input -4..4
    const n = 4097, knee = Math.pow(10, -1.5 / 20), top = Math.pow(10, GUARD_CEILING_DB / 20), curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = 4 * (2 * i / (n - 1) - 1), a = Math.abs(x);
      curve[i] = a <= knee ? x : Math.sign(x) * (knee + (top - knee) * Math.tanh((a - knee) / (top - knee)));
    }
    return curve;
  })();
  // Peak guard: limiter (hold peaks), cap (gain only up to the room), or off.
  const readGuard = () => readChoice('yta-guardmode', ['off', 'cap'], 'limiter');
  settings.guard = readGuard();

  // Purist supersedes all three: no gain, no crossfeed, no bass lift.
  const effPad = () => (settings.unity ? 0 : settings.pad);
  const effFeed = () => (settings.unity ? 'off' : settings.crossfeed);
  // 0 dB is a flat shelf: the same as off.
  const effBeef = () => (settings.unity || !settings.beefDb ? 'off' : settings.beef);
  const effConv = () => !settings.unity && settings.conv.on && !!irBytes;
  const effTube = () => (settings.unity || settings.tube.curve === 'auto' ? 'off' : settings.tube.curve);
  const effSat = () => !settings.unity && settings.sat.on && !!satCurves;
  const wantsEngine = () => effPad() !== 0 || effFeed() !== 'off' || effBeef() !== 'off' || effConv() || effTube() !== 'off' || effSat();
  // dB a full-level signal could exceed full scale (a B-Mode cut can't).
  const beefLifts = () => effBeef() !== 'off' && settings.beefDb > 0;
  const TUBE_OVER_DB = 0.5; // a full swing comes out up to 6% (0.5 dB) above full scale (bae_tubes.py prints each peak)
  // ponytail: the Saturator's three bands each come out at up to full scale; measured on a mastered track the 5.2
  // one-band saturator with its clean bass added back peaked +6.5 dB, so the same allowance. Measure this one if the guard pumps.
  const SAT_OVER_DB = 6.5;
  const overshootDb = () => Math.max(0, effPad()) + (beefLifts() ? BEEF_OVER_DB : 0) + (effConv() ? Math.max(0, settings.conv.trim) : 0) +
    (effTube() !== 'off' ? TUBE_OVER_DB : 0) + (effSat() ? SAT_OVER_DB : 0);
  const effGuard = () => settings.guard === 'limiter' && overshootDb() > 0;

  // The cap: sound arrives already turned down by element volume and can't exceed full level,
  // so gain up to that turn-down can't clip.
  function headroomDb(media) {
    let level = 1;
    // Mute ignored: else unmuting would sound before the gain came down.
    try { level = patchable ? rawGet(media) : media.volume; } catch (_) { level = 1; }
    if (!(level > 0)) return Infinity; // turned right down: any gain is safe
    return Math.max(0, -20 * Math.log10(Math.min(1, level)));
  }
  // Padded-bits gain actually applied, dB.
  function appliedPad(media) {
    const asked = effPad();
    if (settings.guard !== 'cap' || !media) return asked;
    return Math.min(asked, headroomDb(media));
  }
  // B-Mode's lift room: the named amount, plus BEEF_OVER_DB under the cap. A cut needs none.
  const beefRoomDb = () => (!beefLifts() ? 0 : settings.beefDb + (settings.guard === 'cap' ? BEEF_OVER_DB : 0));
  // Level changed: under the cap, so did the room.
  function recap(el) {
    if (settings.guard !== 'cap' || !padded.has(el)) return;
    try { tune(padded.get(el)); } catch (_) { /* keeps its last setting */ }
  }

  let engineError = '';
  function noteError(where, error) {
    const text = error && (error.name || error.message) ? (error.name || 'Error') + ': ' + (error.message || '') : String(error);
    engineError = (where + ' - ' + text).slice(0, 200);
  }

  // Safari reports 'interrupted' as well as 'suspended'; resume anything not running (or closed).
  function wakeEngine() {
    try {
      if (engine && engine.state !== 'running' && engine.state !== 'closed') {
        const done = engine.resume();
        if (done && typeof done.then === 'function') done.then(attachWaiting, error => noteError('resume', error));
      }
    } catch (error) { noteError('resume', error); }
  }

  // A one-pole low-pass for the crossfed sound, as in the classic circuits.
  function lowpass(hz = FEED_CUTOFF_HZ) {
    const a = Math.exp(-2 * Math.PI * hz / engine.sampleRate);
    return engine.createIIRFilter([1 - a], [1, -a]);
  }

  // A first-order shelf: lift exactly `db` at `hz`, levelling off BEEF_OVER_DB
  // further down. A cut (db < 0) swaps zero and pole. popup.js draws the same curve; keep in step.
  function beefShelf(hz, db) {
    const amount = Math.abs(db);
    const top = Math.pow(10, (amount + BEEF_OVER_DB) / 20);
    const at = Math.pow(10, amount / 10);
    const pole = hz * Math.sqrt((at - 1) / (top * top - at));
    const zero = pole * top;
    const kp = Math.tan(Math.PI * pole / engine.sampleRate);
    const kz = Math.tan(Math.PI * zero / engine.sampleRate);
    const lift = [1 + kz, kz - 1], flat = [1 + kp, kp - 1];
    return db > 0 ? engine.createIIRFilter(lift, flat) : engine.createIIRFilter(flat, lift);
  }

  // Level/route changes fade briefly (a waveform jump clicks): scheduled ramps (sample-accurate) or,
  // since Safari has been seen to ignore them on these nodes, timed steps. A missed ramp is set
  // outright and switches this browser to steps (remembered; up to 5.3.1 under another name, set by mistake too).
  const FADE_S = 0.03;
  const SHAPER_WARM_MS = 40;
  const STEPS = 10;        // stepped fade: this many steps...
  const STEP_GAP_MS = 4;   // ...this far apart, about 40 ms in all
  const aimed = new WeakMap(); // param -> the value it was last asked to reach
  let glideMisses = 0;         // how often a scheduled fade had to be corrected
  let stepped = false;
  try { stepped = localStorage.getItem('yta-stepfade2') === '1'; } catch (_) { /* decide again this time */ }

  function stepFade(param, value) {
    const from = Number(param.value);
    if (!Number.isFinite(from) || Math.abs(from - value) < 1e-6) {
      param.value = value;
      return;
    }
    let step = 0;
    const tick = () => {
      if (aimed.get(param) !== value) return; // superseded by a later change
      step++;
      param.value = step >= STEPS ? value : from + (value - from) * step / STEPS;
      if (step < STEPS) setTimeout(tick, STEP_GAP_MS);
    };
    tick();
  }

  function glide(param, value) {
    aimed.set(param, value);
    const sounding = engine.state === 'running';
    if (!sounding) { // nothing is playing through it: no click to avoid
      param.value = value;
      return;
    }
    if (stepped) {
      stepFade(param, value);
      return;
    }
    let scheduled = false;
    try {
      const now = engine.currentTime;
      if (Number.isFinite(now) && typeof param.linearRampToValueAtTime === 'function') {
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
        param.linearRampToValueAtTime(value, now + FADE_S);
        scheduled = true;
      }
    } catch (_) { scheduled = false; }
    if (!scheduled) {
      stepFade(param, value);
      return;
    }
    setTimeout(() => {
      if (aimed.get(param) !== value) return; // superseded by a later change
      if (Math.abs(param.value - value) <= 1e-3 * Math.max(1, Math.abs(value))) return;
      try { param.cancelScheduledValues(0); } catch (_) { /* nothing scheduled */ }
      param.value = value;
      glideMisses++;
      if (!stepped) {
        stepped = true;
        try { localStorage.setItem('yta-stepfade2', '1'); } catch (_) { /* found again next time */ }
      }
    }, 150);
  }

  function cut(node) {
    try { if (node && typeof node.disconnect === 'function') node.disconnect(); } catch (_) { /* already apart */ }
  }

  function cutBand(band) { // one of the Saturator's shapers, with its gain
    try { band.from.disconnect(band.made); } catch (_) { /* already apart */ }
    cut(band.made);
    cut(band.out);
  }

  // Saturator's mid/side: three 2x2 mixes of the channels, [out][in], as gains (glided, so switching
  // doesn't click). Through the bands (P), round them clean (C), then back to left and right (D).
  // Mid is (L+R)/2 and side (L-R)/2, so L = mid + side and R = mid - side.
  const I2 = [[1, 0], [0, 1]], O2 = [[0, 0], [0, 0]], LR = [[1, 1], [1, -1]];
  const MS_MATRICES = {
    stereo: [I2, O2, I2],
    mid: [[[0.5, 0.5], [0, 0]], [[0, 0], [0.5, -0.5]], LR],
    side: [[[0, 0], [0.5, -0.5]], [[0.5, 0.5], [0, 0]], LR],
    none: [O2, O2, I2]
  };
  //   satDrive -> msIn -+-> P -> crossover -> bass / mid / treble shapers -+-> msSum -> D -> msOut -> satOut
  //                      +-> C -> clean (a straight-line 4x shaper, as late) -+
  // Crossover: xLp and xHp, Butterworth; mid is in - xLp - xHp, so unshaped the bands add back to exactly the input.
  function buildBands(chain) {
    const stereo = () => { // two channels whatever comes in: mono plays in both
      const made = engine.createGain();
      made.channelCount = 2;
      made.channelCountMode = 'explicit';
      made.channelInterpretation = 'speakers';
      return made;
    };
    const matrix = (from, to) => {
      const split = engine.createChannelSplitter(2), merge = engine.createChannelMerger(2);
      from.connect(split);
      merge.connect(to);
      return [0, 1].map(o => [0, 1].map(i => {
        const gain = engine.createGain();
        gain.gain.value = 0;
        split.connect(gain, i);
        gain.connect(merge, 0, o);
        return gain;
      }));
    };
    const filter = type => {
      const made = engine.createBiquadFilter();
      made.type = type;
      made.Q.value = -3.0103; // in dB here: Butterworth
      return made;
    };
    chain.msIn = stereo();
    chain.bandIn = stereo();
    chain.cleanIn = stereo();
    chain.msSum = stereo();
    chain.msOut = engine.createGain();
    chain.msOut.gain.value = 0;
    chain.satDrive.connect(chain.msIn);
    chain.msP = matrix(chain.msIn, chain.bandIn);
    chain.msC = matrix(chain.msIn, chain.cleanIn);
    chain.msD = matrix(chain.msSum, chain.msOut);
    noRumble(chain.msOut, chain.satOut);
    chain.xLp = filter('lowpass');
    chain.xHp = filter('highpass');
    chain.xMid = engine.createGain();
    for (const band of [chain.xLp, chain.xHp]) {
      const minus = engine.createGain();
      minus.gain.value = -1;
      chain.bandIn.connect(band);
      band.connect(minus);
      minus.connect(chain.xMid);
    }
    chain.bandIn.connect(chain.xMid);
    const clean = engine.createWaveShaper();
    clean.curve = new Float32Array([-tubeSpan, tubeSpan]);
    clean.oversample = '4x';
    chain.cleanIn.connect(clean);
    clean.connect(chain.msSum);
  }

  // Curves that bend one way add DC and tones below 20 Hz, which can make an amp protect itself: a
  // fourth-order Butterworth high-pass after them, at 20 Hz.
  function noRumble(from, to) {
    for (const q of [-5.3329, 2.3226]) { // in dB here
      const made = engine.createBiquadFilter();
      made.type = 'highpass';
      made.frequency.value = 20;
      made.Q.value = q;
      from.connect(made);
      from = made;
    }
    from.connect(to);
  }

  // Seven stages, each with an in and out, joined in settings.order (see wire):
  //
  //   beef   pre -+-> flat ----------+-> beefOut
  //               +-> shelf -> out --+
  //   feed   feedIn -> split L/R -> (direct + crossfed) -> merge -> feedOut
  //   tube   tubeIn -+-> tubeThru ----------------------------+-> tubeOut
  //                  +-> tubeDrive -> shaper -> tubeMakeup ----+  (through noRumble)
  //   sat    satIn -+-> satThru -------------------------------+-> satOut
  //                 +-> satDrive -> mid/side and three bands ---+  (see buildBands, built when first on; through noRumble)
  //   conv   convIn -+-> dry ----------------------------------+-> convOut
  //                  +-> delay -> convolver -> wet -> convTrim -+
  //   pad    gain
  //   guard  guardIn -+-> thru -----------+-> guardOut
  //                   +-> limiter -> trim -+
  //
  // Each stage fades between branches: flat/shelf, thru/limiter, dry/wet, thru/shaper.
  function buildChain(media) {
    const source = openSource(media);
    const split = engine.createChannelSplitter(2);
    const merge = engine.createChannelMerger(2);
    const gain = engine.createGain();
    const chain = { gain, direct: [], cross: [], filters: [], delays: [], feedHz: FEED_CUTOFF_HZ, split, pre: null, flat: null, shelf: null, shelfOut: null,
      beef: 'off', thru: null, limiter: null, trim: null, guarded: false, media, source, head: null, order: '',
      convolver: null, convKey: '', shaper: null, tubeKey: '', satShapers: null, satKey: '' };
    for (const side of [0, 1]) {
      const direct = engine.createGain();
      split.connect(direct, side);
      direct.connect(merge, 0, side);
      const filter = lowpass();
      const delay = engine.createDelay(0.01);
      delay.delayTime.value = FEED_DELAY_S;
      const cross = engine.createGain();
      split.connect(filter, side);
      filter.connect(delay);
      delay.connect(cross);
      cross.connect(merge, 0, 1 - side); // into the opposite channel
      chain.direct.push(direct);
      chain.cross.push(cross);
      chain.filters.push(filter);
      chain.delays.push(delay);
    }
    const node = () => engine.createGain();
    // beef
    chain.pre = node();
    chain.flat = node();
    chain.beefOut = node();
    chain.pre.connect(chain.flat);
    chain.flat.connect(chain.beefOut);
    // feed
    chain.feedIn = node();
    chain.feedOut = node();
    chain.feedIn.connect(split);
    merge.connect(chain.feedOut);
    // conv
    chain.convIn = node();
    chain.convDry = node();
    chain.convWet = node();
    chain.convWet.gain.value = 0;
    chain.convTrim = node();
    chain.convDelay = engine.createDelay(0.05);
    chain.convOut = node();
    chain.convIn.connect(chain.convDry);
    chain.convDry.connect(chain.convOut);
    chain.convIn.connect(chain.convDelay);
    chain.convWet.connect(chain.convTrim);
    chain.convTrim.connect(chain.convOut);
    // tube (the shaper joins when it is switched on; see tune)
    chain.tubeIn = node();
    chain.tubeThru = node();
    chain.tubeDrive = node();
    chain.tubeMakeup = node();
    chain.tubeMakeup.gain.value = 0;
    chain.tubeOut = node();
    chain.tubeIn.connect(chain.tubeThru);
    chain.tubeThru.connect(chain.tubeOut);
    chain.tubeIn.connect(chain.tubeDrive);
    noRumble(chain.tubeMakeup, chain.tubeOut);
    // sat
    chain.satIn = node();
    chain.satThru = node();
    chain.satDrive = node();
    chain.satOut = node();
    chain.satIn.connect(chain.satThru);
    chain.satThru.connect(chain.satOut);
    chain.satIn.connect(chain.satDrive);
    media.addEventListener('volumechange', () => curveLevels(chain)); // the player's turn-down, kept up (see curveLevels)
    // guard
    chain.guardIn = node();
    chain.thru = node();
    chain.guardOut = node();
    chain.guardIn.connect(chain.thru);
    chain.thru.connect(chain.guardOut);
    chain.stages = {
      beef: [chain.pre, chain.beefOut], feed: [chain.feedIn, chain.feedOut], tube: [chain.tubeIn, chain.tubeOut], sat: [chain.satIn, chain.satOut], conv: [chain.convIn, chain.convOut],
      pad: [gain, gain], guard: [chain.guardIn, chain.guardOut]
    };
    wire(chain);
    // Analyser to detect incoming sound (see listen); outputs via a closed gain so the engine keeps running.
    if (typeof engine.createAnalyser === 'function') {
      chain.ear = engine.createAnalyser();
      chain.ear.fftSize = 1024;
      const closed = engine.createGain();
      closed.gain.value = 0;
      source.connect(chain.ear);
      chain.ear.connect(closed);
      closed.connect(engine.destination);
    }
    padded.set(media, chain);
    return chain;
  }

  // Source -> stages in order -> output. Only the links between stages change.
  // ponytail: rewires at once, so a reorder can click; fade the output around it if that bothers anyone
  function wire(chain) {
    const order = settings.order.join(',');
    if (chain.order === order) return;
    if (chain.head) { try { chain.source.disconnect(chain.head); } catch (_) { /* already apart */ } }
    for (const stage of STAGES) cut(chain.stages[stage][1]);
    let from = chain.source;
    for (const stage of settings.order) {
      from.connect(chain.stages[stage][0]);
      from = chain.stages[stage][1];
    }
    from.connect(engine.destination);
    chain.head = chain.stages[settings.order[0]][0];
    chain.order = order;
  }

  // Harmonics and the Saturator work on the track as mastered: sound reaches the chain already turned
  // down by the player (its volume and loudness normalization), so it comes up by that much into the
  // curves and goes back down after. Without this a turned-down track barely reaches them.
  // ponytail: capped at 30 dB of turn-down; below that the volume is near silent anyway
  function playerLevel(media) {
    let level = 1;
    try { level = patchable ? rawGet(media) : media.volume; } catch (_) { level = 1; }
    return level > 0 ? Math.min(1, Math.max(0.0316, level)) : 1; // turned right down: nothing to hear either way
  }
  function curveLevels(chain) {
    const level = playerLevel(chain.media);
    const tubeOn = !!chain.shaper, driveGain = Math.pow(10, settings.tube.drive / 20);
    // Only what leads somewhere: a gain nothing listens to never moves, and glide would take that for a browser that can't fade.
    if (tubeOn) glide(chain.tubeDrive.gain, driveGain / (tubeSpan * level)); // the curves run over +-tubeSpan
    glide(chain.tubeMakeup.gain, tubeOn ? level / driveGain : 0);
    if (chain.msIn) glide(chain.satDrive.gain, 1 / (tubeSpan * level)); // the Saturator's drive is in its curves
    if (chain.msOut) glide(chain.msOut.gain, chain.satShapers ? level : 0);
  }

  function tune(chain) {
    wire(chain);
    glide(chain.gain.gain, Math.pow(10, appliedPad(chain.media) / 20)); // dB -> multiplier
    const feed = effFeed();
    // Scaled so the two paths never add up to more than full level.
    const amount = feed === 'off' ? 0 : Math.pow(10, -feedDbOf(feed) / 20);
    for (const node of chain.direct) glide(node.gain, 1 / (1 + amount));
    for (const node of chain.cross) glide(node.gain, amount / (1 + amount));
    const custom = feed === 'custom' ? settings.feedCustom : null;
    const hz = custom ? custom.hz : feedFlat(feed) ? Infinity : FEED_CUTOFF_HZ; // Infinity: no low-pass
    for (const delay of chain.delays) delay.delayTime.value = custom ? custom.us / 1e6 : feedFlat(feed) ? 0 : FEED_DELAY_S;
    if (chain.feedHz !== hz) { // cutoff is fixed at creation, so replace the filters
      chain.filters.forEach((old, side) => {
        try { chain.split.disconnect(old, side); } catch (_) { /* already apart */ }
        cut(old);
        const fresh = lowpass(hz);
        chain.split.connect(fresh, side);
        fresh.connect(chain.delays[side]);
        chain.filters[side] = fresh;
      });
      chain.feedHz = hz;
    }

    // Convolution: rebuilt when the response changes; removed when off.
    const conv = settings.conv;
    if (effConv() && !irDecoded) needIr();
    const convOn = effConv() && !!irDecoded;
    const key = convOn ? [irStamp, conv.channels, conv.length, conv.norm].join('/') : '';
    if (chain.convKey !== key) {
      if (chain.convolver) {
        try { chain.convDelay.disconnect(chain.convolver); } catch (_) { /* already apart */ } // or it stays in memory, still fed
        cut(chain.convolver);
      }
      chain.convolver = null;
      if (convOn) {
        try {
          const convolver = engine.createConvolver();
          convolver.normalize = conv.norm; // must be set before the buffer
          convolver.buffer = shapedIr();
          chain.convDelay.connect(convolver);
          convolver.connect(chain.convWet);
          chain.convolver = convolver;
        } catch (error) { noteError('convolution', error); }
      }
      chain.convKey = key;
    }
    const wet = chain.convolver ? conv.mix : 0;
    glide(chain.convDry.gain, 1 - wet);
    glide(chain.convWet.gain, wet);
    glide(chain.convTrim.gain, Math.pow(10, conv.trim / 20));
    chain.convDelay.delayTime.value = conv.delay;

    // Tube: curve redrawn when curve or mix changes; removed when off.
    const tube = curveOf(effTube()) ? effTube() : 'off';
    const tubeKey = tube === 'off' ? '' : tube + '/' + settings.tube.mix;
    const shaper = to => {
      const made = engine.createWaveShaper();
      made.oversample = '4x'; // keeps the harmonics of high notes from folding back down
      made.connect(to);
      return made;
    };
    if (chain.tubeKey !== tubeKey) {
      if (tube === 'off') {
        const old = chain.shaper; // faded out below, taken apart once silent
        chain.shaper = null;
        setTimeout(() => {
          try { chain.tubeDrive.disconnect(old); } catch (_) { /* already apart */ }
          cut(old);
        }, 250);
      } else {
        try {
          if (!chain.shaper) {
            chain.shaper = shaper(chain.tubeMakeup);
            chain.tubeDrive.connect(chain.shaper);
          }
          const points = curveOf(tube), mix = settings.tube.mix;
          const curve = new Float32Array(points.length);
          for (let i = 0; i < points.length; i++) curve[i] = mix * points[i] + (1 - mix) * tubeSpan * (2 * i / (points.length - 1) - 1);
          chain.shaper.curve = curve;
        } catch (error) { noteError('tube', error); }
      }
      chain.tubeKey = tubeKey;
    }
    glide(chain.tubeThru.gain, chain.shaper ? 0 : 1);

    // Saturator: three shapers (bass, mid, treble), each curve with its drive and mix in; removed when off.
    const satKey = effSat() ? String(satStamp) : '';
    if (chain.satKey !== satKey) {
      if (!satKey) {
        const old = chain.satShapers; // faded out below, taken apart once silent
        chain.satShapers = null;
        if (old) {
          setTimeout(() => {
            old.forEach(cutBand);
          }, 250);
        }
      } else {
        try {
          if (!chain.msIn) buildBands(chain);
          // A new curve in place of the old one would jump: a new shaper fades in as the old one fades out,
          // once it's warm (its 4x filters start empty, and that would jump too).
          const was = chain.satShapers || [];
          chain.satShapers = [chain.xLp, chain.xMid, chain.xHp].map((from, i) => {
            const key = String(satCurves[i]);
            if (was[i] && was[i].key === key) return was[i];
            const out = engine.createGain(), made = shaper(out);
            made.curve = new Float32Array(satCurves[i]);
            out.gain.value = was[i] ? 0 : 1;
            out.connect(chain.msSum);
            from.connect(made);
            if (was[i]) {
              setTimeout(() => {
                glide(out.gain, 1);
                glide(was[i].out.gain, 0);
                setTimeout(() => cutBand(was[i]), 250);
              }, SHAPER_WARM_MS);
            }
            return { from, made, out, key };
          });
        } catch (error) { noteError('sat', error); }
      }
      chain.satKey = satKey;
    }
    const satOn = !!chain.satShapers;
    glide(chain.satThru.gain, satOn ? 0 : 1);
    curveLevels(chain);
    if (chain.msIn) { // built once on this page: its crossovers, and what goes through the bands
      glide(chain.xLp.frequency, settings.sat.xo[0]);
      glide(chain.xHp.frequency, settings.sat.xo[1]);
      MS_MATRICES[satOn ? settings.sat.mode : 'none'].forEach((m, k) => {
        [chain.msP, chain.msC, chain.msD][k].forEach((row, o) => row.forEach((gain, i) => glide(gain.gain, m[o][i])));
      });
    }

    const beef = effBeef();
    const shape = beef === 'off' ? 'off' : beef + '/' + settings.beefDb; // a new amount needs a new shelf too
    if (chain.beef !== shape) {
      const oldShelf = chain.shelf;
      const oldOut = chain.shelfOut;
      if (oldOut) {
        glide(oldOut.gain, 0);
        setTimeout(() => {
          try { chain.pre.disconnect(oldShelf); } catch (_) { /* already apart */ }
          cut(oldShelf);
          cut(oldOut);
        }, 250);
      }
      chain.shelf = null;
      chain.shelfOut = null;
      if (beef !== 'off') {
        chain.shelf = beefShelf(Number(beef), settings.beefDb);
        chain.shelfOut = engine.createGain();
        chain.shelfOut.gain.value = 0; // joins the route silent, then fades in
        chain.pre.connect(chain.shelf);
        chain.shelf.connect(chain.shelfOut);
        chain.shelfOut.connect(chain.beefOut);
        glide(chain.shelfOut.gain, 1);
      }
      glide(chain.flat.gain, beef === 'off' ? 1 : 0);
      chain.beef = shape;
    }
    glide(chain.pre.gain, Math.pow(10, -beefRoomDb() / 20));

    // Limiter: threshold puts the worst case at GUARD_CEILING_DB; `trim` cancels the fixed makeup gain.
    const guard = effGuard() && typeof engine.createDynamicsCompressor === 'function';
    if (guard && !chain.limiter) {
      chain.limiter = engine.createDynamicsCompressor();
      chain.limiter.knee.value = 0;
      chain.limiter.ratio.value = GUARD_RATIO;
      chain.limiter.attack.value = 0.001;
      chain.limiter.release.value = 0.1;
      chain.trim = engine.createGain();
      chain.trim.gain.value = 0; // joins the route silent, then fades in
      chain.guardIn.connect(chain.limiter);
      chain.limiter.connect(chain.trim);
      // The browser's compressor lets the fastest peaks through: a soft clip after it leaves everything
      // below -1.5 dB alone and bends the rest towards -0.3 dB, so nothing clips hard. Over 4x full level.
      chain.clipIn = engine.createGain();
      chain.clipIn.gain.value = 0.25;
      chain.clip = engine.createWaveShaper();
      chain.clip.curve = SOFT_CLIP;
      chain.clip.oversample = '4x';
      chain.trim.connect(chain.clipIn);
      chain.clipIn.connect(chain.clip);
      // Peaks pressed down on one side only leave DC again: a gentle 2 Hz high-pass, which hardly moves the peaks.
      const w = Math.tan(Math.PI * 2 / engine.sampleRate);
      const noDc = engine.createIIRFilter([1 / (1 + w), -1 / (1 + w)], [1, (w - 1) / (1 + w)]);
      chain.clip.connect(noDc);
      noDc.connect(chain.guardOut);
    }
    if (chain.limiter) {
      let level = 0;
      if (guard) {
        const slope = 1 - 1 / GUARD_RATIO;
        const threshold = (GUARD_CEILING_DB - overshootDb() / GUARD_RATIO) / slope;
        glide(chain.limiter.threshold, threshold);
        const makeupDb = -0.6 * threshold * slope; // as the Web Audio specification defines it
        level = Math.pow(10, -makeupDb / 20);
      }
      glide(chain.trim.gain, level);
    }
    glide(chain.thru.gain, guard ? 0 : 1);
    chain.guarded = guard;
  }

  // Safari plays streamed video (YouTube, Spotify) itself and hands the engine silence; the popup says so.
  // Any sound proves it works; seconds aloud with none proves it doesn't.
  const DEAF_AFTER_MS = 3000;
  let earBuffer = null;

  function listen(media) {
    const chain = padded.get(media);
    if (!chain || !chain.ear || chain.heard) return;
    const aloud = !media.paused && !media.muted && !(media.readyState < 3) &&
      (patchable ? rawGet(media) : media.volume) > 0 && engine.state === 'running';
    const now = Date.now();
    if (!aloud) { chain.checked = 0; return; }
    // Where BAE plays the sound, silence counts only while it should be playing.
    const rb = rebuilds.get(media);
    if (rb && (!rb.anchor || rb.failed || rb.resting)) { chain.checked = 0; return; }
    if (captureOut.has(media) && !silenced.has(media)) { chain.checked = 0; return; }
    try {
      if (!earBuffer || earBuffer.length !== chain.ear.fftSize) earBuffer = new Float32Array(chain.ear.fftSize);
      chain.ear.getFloatTimeDomainData(earBuffer);
      for (let i = 0; i < earBuffer.length; i++) {
        if (earBuffer[i] !== 0) { chain.heard = true; return; }
      }
    } catch (_) { return; }
    if (chain.checked) chain.silentMs = (chain.silentMs || 0) + Math.min(now - chain.checked, 2000);
    chain.checked = now;
  }

  // Sound known not to reach the engine.
  function deaf(media) {
    const chain = padded.get(media);
    return !!chain && !!chain.ear && !chain.heard && (chain.silentMs || 0) >= DEAF_AFTER_MS;
  }

  // dB the peak guard is holding back now (0 or more).
  function guardDb(media) {
    const chain = padded.get(media);
    if (!chain || !chain.guarded) return 0;
    if (media.paused) return 0; // the limiter keeps its last reading while paused; that isn't "now"
    const reduction = Number(chain.limiter.reduction);
    return Number.isFinite(reduction) && reduction < 0 ? -reduction : 0;
  }

  // A new engine is silent until a user gesture; rerouting earlier would mute the video.
  function attachWaiting() {
    if (!engine || engine.state !== 'running') return;
    for (const media of Array.from(waiting)) {
      waiting.delete(media);
      try { if (!padded.has(media)) tune(buildChain(media)); }
      catch (error) {
        noteError('wiring', error);
        if (!padded.has(media)) unsilence(media);     // never leave an element silent with nothing playing for it
        if (error && error.retry) waiting.add(media); // not ready yet: try again on the next nudge
      }
    }
  }

  function applyPad(media) {
    if (corsBroken && srcProp && BCBITS.test(String(srcProp.get.call(media)))) playCopy(media, String(srcProp.get.call(media))); // an effect switched on mid-track
    if (padded.has(media)) {
      try { tune(padded.get(media)); } catch (error) { noteError('settings', error); }
      wakeEngine();
      return;
    }
    if (!wantsEngine() || !AudioEngine) return; // leave the audio path alone until asked
    try {
      if (!engine) {
        engine = new AudioEngine();
        engine.addEventListener('statechange', attachWaiting);
        route(media);
      }
      waiting.add(media);
      wakeEngine();
      attachWaiting();
    } catch (error) { noteError('start', error); }
  }

  // Browsers disagree on which events are user gestures, so try them all.
  for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click', 'touchend', 'keydown', 'keyup']) {
    document.addEventListener(type, () => {
      wakeEngine();
      attachWaiting();
    }, true);
  }
  document.addEventListener('playing', event => {
    if (wantsEngine() && event.target instanceof HTMLMediaElement && !event.target.muted) applyPad(event.target);
  }, true);

  /* ------------- experimental: other ways of getting at the sound ------------- */

  // Ways into the engine:
  //   tap      route the element in (standard); Safari gives silence for streamed video
  //   capture  a live stream of the element's sound
  //   rebuild  decode the downloaded audio stream here and play it in step with the picture
  // Read once at page load: tap and rebuild must be set up before the player starts.

  function silence(el) {
    if (silenced.has(el)) return;
    silenced.set(el, nativeGet(el));
    nativeSet(el, 0);
  }
  function unsilence(el) {
    if (!silenced.has(el)) return;
    const level = silenced.get(el);
    silenced.delete(el);
    levelNode.delete(el);
    nativeSet(el, unit(level));
  }
  // Copy the element's level and mute onto the node carrying it.
  function carryLevel(el) {
    const node = levelNode.get(el);
    if (!node || !silenced.has(el)) return;
    const level = el.muted ? 0 : silenced.get(el);
    if (engine) glide(node.gain, level); else node.gain.value = level;
  }
  // `node` now plays this element's sound, with its level and mute.
  const levelWatched = new WeakSet();
  function takeSound(media, node) {
    if (silenced.has(media)) return;
    silence(media);
    levelNode.set(media, node);
    node.gain.value = media.muted ? 0 : silenced.get(media);
    if (!levelWatched.has(media)) {
      levelWatched.add(media);
      media.addEventListener('volumechange', () => carryLevel(media));
    }
  }

  function bufferAhead(media) {
    try {
      const ranges = media.buffered;
      const now = media.currentTime;
      for (let i = 0; i < ranges.length; i++) {
        if (ranges.start(i) <= now + 0.1 && ranges.end(i) > now) return ranges.end(i) - now;
      }
    } catch (_) { /* no ranges to read */ }
    return 0;
  }

  // Rebuild only: seconds decoded ahead; null elsewhere.
  function decodedAhead(media) {
    const rb = rebuilds.get(media);
    if (!rb || rb.failed) return null;
    const now = media.currentTime;
    let end = now;
    for (const chunk of rb.ready) if (chunk.t <= end + 0.05 && chunk.t + chunk.dur > end) end = chunk.t + chunk.dur;
    return Math.max(0, end - now);
  }

  // Nothing to process: capture/rebuild hand the sound back.
  const captureOut = new WeakMap(); // element -> the node playing its captured sound
  function restPath(media) {
    const node = captureOut.get(media);
    if (!node) return; // the rebuild path looks after itself, in pump
    if (wantsEngine()) {
      takeSound(media, node);
      carryLevel(media);
    } else if (silenced.has(media)) {
      unsilence(media);
      glide(node.gain, 0);
    }
  }

  function openSource(media) {
    if (audioPath === 'capture') return captureSource(media);
    if (audioPath === 'rebuild') return rebuildSource(media);
    return engine.createMediaElementSource(media);
  }

  /* capture */

  function captureSource(media) {
    const grab = media.captureStream || media.mozCaptureStream;
    if (typeof grab !== 'function') throw new Error("this browser can't capture a video's sound (no captureStream)");
    const stream = grab.call(media);
    if (!stream.getAudioTracks().length) {
      const error = new Error('the video has no sound track yet');
      error.retry = true; // try again when it starts playing
      throw error;
    }
    const tapped = engine.createMediaStreamSource(stream);
    // Chrome goes on playing the element as well; Firefox's version doesn't.
    if (media.captureStream && patchable) {
      const out = engine.createGain();
      tapped.connect(out);
      captureOut.set(media, out);
      takeSound(media, out);
      return out;
    }
    return tapped;
  }

  /* rebuild: reading the stream */

  // The player appends fragmented MP4 (moov, then moof + mdat pairs); parsed only as far as AAC needs.
  const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const u64 = (b, o) => u32(b, o) * 4294967296 + u32(b, o + 4);

  // visit(name, start, end) per box in from..to (start/end bound its contents); stops on false.
  function eachBox(b, from, to, visit) {
    let o = from;
    while (o + 8 <= to) {
      let size = u32(b, o);
      let head = 8;
      if (size === 1) {
        if (o + 16 > to) return;
        size = u64(b, o + 8);
        head = 16;
      } else if (size === 0) {
        size = to - o;
      }
      if (size < head || o + size > to) return;
      if (visit(boxTag(b, o + 4), o + head, o + size) === false) return;
      o += size;
    }
  }

  function descriptor(b, o) {
    let length = 0;
    let i = o + 1;
    for (let k = 0; k < 4; k++) {
      const c = b[i++];
      length = (length << 7) | (c & 0x7f);
      if (!(c & 0x80)) break;
    }
    return { kind: b[o], body: i, end: i + length };
  }

  // AudioSpecificConfig, from an esds box.
  function readEsds(b, from, to) {
    const es = descriptor(b, from);
    if (es.kind !== 0x03) return null;
    let o = es.body + 2;
    const flags = b[o++];
    if (flags & 0x80) o += 2;
    if (flags & 0x40) o += 1 + b[o];
    if (flags & 0x20) o += 2;
    const config = descriptor(b, o);
    if (config.kind !== 0x04) return null;
    const info = descriptor(b, config.body + 13);
    if (info.kind !== 0x05 || info.end > to) return null;
    return b.slice(info.body, info.end);
  }

  function readInit(b, from, to) {
    const config = { timescale: 0, codec: '', setup: null, rate: 0, channels: 0, frame: 0, blocked: '' };
    eachBox(b, from, to, (name, s, e) => {
      if (name === 'mvex') {
        eachBox(b, s, e, (n2, s2) => { if (n2 === 'trex') config.frame = u32(b, s2 + 12); });
      }
      if (name !== 'trak') return;
      eachBox(b, s, e, (n2, s2, e2) => {
        if (n2 !== 'mdia') return;
        eachBox(b, s2, e2, (n3, s3, e3) => {
          if (n3 === 'mdhd') config.timescale = b[s3] === 1 ? u32(b, s3 + 20) : u32(b, s3 + 12);
          if (n3 !== 'minf') return;
          eachBox(b, s3, e3, (n4, s4, e4) => {
            if (n4 !== 'stbl') return;
            eachBox(b, s4, e4, (n5, s5, e5) => {
              if (n5 !== 'stsd') return;
              eachBox(b, s5 + 8, e5, (entry, s6, e6) => {
                if (entry === 'enca') config.blocked = 'this audio is copy-protected';
                if (entry !== 'mp4a') return false;
                config.channels = (b[s6 + 16] << 8) | b[s6 + 17];
                config.rate = (b[s6 + 24] << 8) | b[s6 + 25];
                eachBox(b, s6 + 28, e6, (n7, s7, e7) => {
                  if (n7 === 'esds') config.setup = readEsds(b, s7 + 4, e7);
                });
                return false;
              });
            });
          });
        });
      });
    });
    if (config.setup && config.setup.length >= 2) config.codec = 'mp4a.40.' + (config.setup[0] >> 3);
    return config;
  }

  // A moof's frames: each run's start, each frame's duration and size.
  function readFragment(b, from, to) {
    const fragment = { base: 0, runs: [] };
    eachBox(b, from, to, (name, s, e) => {
      if (name !== 'traf') return;
      let frame = 0;
      let bytes = 0;
      eachBox(b, s, e, (n2, s2) => {
        if (n2 === 'tfhd') {
          const flags = u32(b, s2) & 0xffffff;
          let o = s2 + 8;
          if (flags & 0x01) o += 8;
          if (flags & 0x02) o += 4;
          if (flags & 0x08) { frame = u32(b, o); o += 4; }
          if (flags & 0x10) { bytes = u32(b, o); o += 4; }
        } else if (n2 === 'tfdt') {
          fragment.base = b[s2] === 1 ? u64(b, s2 + 4) : u32(b, s2 + 4);
        } else if (n2 === 'trun') {
          const flags = u32(b, s2) & 0xffffff;
          const count = u32(b, s2 + 4);
          let o = s2 + 8;
          const run = { offset: null, samples: [] };
          if (flags & 0x001) { run.offset = u32(b, o) | 0; o += 4; }
          if (flags & 0x004) o += 4;
          for (let i = 0; i < count; i++) {
            const sample = { time: frame, bytes };
            if (flags & 0x100) { sample.time = u32(b, o); o += 4; }
            if (flags & 0x200) { sample.bytes = u32(b, o); o += 4; }
            if (flags & 0x400) o += 4;
            if (flags & 0x800) o += 4;
            run.samples.push(sample);
          }
          fragment.runs.push(run);
        }
      });
      return false; // an audio stream has a single track
    });
    return fragment;
  }

  // keepBuffered: start
  // ponytail: a wide margin, not a tight one. Frames are dropped only when they are this far from
  // anything the player holds, so a small mismatch between frame times and buffered (AAC priming,
  // Safari's rounding) can never cut audio near the playhead. Costs ~1 MB of extra audio per range
  // edge at 128 kbps; tighten only if Safari measurements show buffered matches frame times.
  const SLACK_S = 30;
  // Drops, in place, the frames ({ t, d } in seconds, in order of t) that overlap no range, each
  // widened by SLACK_S; returns how many. No ranges: drops nothing.
  function keepBuffered(frames, ranges) {
    if (!ranges.length) return 0;
    const before = frames.length;
    const firstWhere = test => { // frames are in time order, so `test` turns true once and stays true
      let lo = 0;
      let hi = frames.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (test(frames[mid])) hi = mid; else lo = mid + 1;
      }
      return lo;
    };
    let end = frames.length; // frames from here on are already dealt with
    for (let k = ranges.length - 1; k >= 0; k--) {
      const after = firstWhere(f => f.t >= ranges[k][1] + SLACK_S); // first frame past this range
      if (after < end) frames.splice(after, end - after);
      end = Math.min(end, firstWhere(f => f.t + f.d > ranges[k][0] - SLACK_S)); // first frame in it
    }
    if (end > 0) frames.splice(0, end); // before the first range
    return before - frames.length;
  }
  // keepBuffered: end

  // One audio stream: config and frames in time order, kept only while the player's SourceBuffer holds them.
  function makeStore() {
    const store = { config: null, frames: [], blocked: '', bytes: 0 };
    let held = new Uint8Array(0); // the tail end of a box still arriving
    let fragment = null;
    let fragmentSize = 0;

    function addFrame(frame) {
      const frames = store.frames;
      const last = frames[frames.length - 1];
      if (!last || frame.t > last.t + 1e-6) { frames.push(frame); return; }
      let lo = 0;
      let hi = frames.length;
      while (lo < hi) { // first frame at or after this time
        const mid = (lo + hi) >> 1;
        if (frames[mid].t < frame.t - 1e-6) lo = mid + 1; else hi = mid;
      }
      if (lo < frames.length && Math.abs(frames[lo].t - frame.t) <= 1e-6) frames[lo] = frame; // a re-download
      else frames.splice(lo, 0, frame);
    }

    function takeData(box, head, shift) {
      const config = store.config;
      if (!fragment || !config || !config.timescale) return;
      let time = fragment.base;
      let pos = head;
      for (const run of fragment.runs) {
        if (run.offset !== null) pos = run.offset - fragmentSize; // offsets count from the start of the moof
        for (const sample of run.samples) {
          const length = sample.time || config.frame || 1024;
          if (sample.bytes > 0 && pos >= head && pos + sample.bytes <= box.length) {
            addFrame({ t: time / config.timescale + shift, d: length / config.timescale, data: box.slice(pos, pos + sample.bytes) });
          }
          pos += sample.bytes;
          time += length;
        }
      }
      fragment = null;
    }

    store.reset = () => { held = new Uint8Array(0); fragment = null; };

    // `bytes`: the next piece, exactly as the player appended it.
    store.feed = (bytes, shift) => {
      store.bytes += bytes.length;
      const all = new Uint8Array(held.length + bytes.length);
      all.set(held, 0);
      all.set(bytes, held.length);
      let o = 0;
      while (all.length - o >= 8) {
        let size = u32(all, o);
        let head = 8;
        const name = boxTag(all, o + 4);
        if (size === 1) {
          if (all.length - o < 16) break;
          size = u64(all, o + 8);
          head = 16;
        }
        // Not a box start (the player jumped): drop held bytes.
        if (!/^[A-Za-z0-9 ]{4}$/.test(name) || size < head || size > 0x4000000) { o = all.length; fragment = null; break; }
        if (all.length - o < size) break; // the rest of this box is still to come
        if (name === 'moov') {
          store.config = readInit(all, o + head, o + size);
          store.blocked = store.config.blocked;
        } else if (name === 'moof') {
          fragment = readFragment(all, o + head, o + size);
          fragmentSize = size;
        } else if (name === 'mdat') {
          takeData(all.subarray(o, o + size), head, shift || 0);
        }
        o += size;
      }
      held = all.slice(o);
    };
    return store;
  }

  const storeOf = new WeakMap();   // SourceBuffer -> store
  const storesIn = new WeakMap();  // MediaSource -> its audio store
  const sourceAt = new Map();      // object URL -> MediaSource
  let newestStore = null;
  let otherAudio = '';             // an audio format seen that this can't read

  if (audioPath === 'rebuild') {
    for (const Source of [window.MediaSource, window.ManagedMediaSource]) {
      const proto = Source && Source.prototype;
      if (!proto || !Object.prototype.hasOwnProperty.call(proto, 'addSourceBuffer')) continue;
      wrap(proto, 'addSourceBuffer', original => function (mime) {
        const buffer = original.apply(this, arguments);
        try {
          const low = String(mime).toLowerCase();
          if (low.startsWith('audio/mp4') && low.includes('mp4a')) {
            const store = makeStore();
            storeOf.set(buffer, store);
            store.buffer = buffer;
            // Keep only the frames the player still holds. Frames are fed when an append starts but
            // buffered includes them only when it ends, so mid-update the trim waits for updateend.
            const trimStore = () => {
              if (buffer.updating) {
                if (!store.trimPending) {
                  store.trimPending = true;
                  buffer.addEventListener('updateend', () => { store.trimPending = false; trimStore(); }, { once: true });
                }
                return;
              }
              const ranges = rangesOf(buffer);
              if (ranges === null) { store.frames.length = 0; return; } // detached
              keepBuffered(store.frames, ranges);
            };
            buffer.addEventListener(buffer.onbufferedchange !== undefined ? 'bufferedchange' : 'updateend', trimStore);
            if (!storesIn.has(this)) {
              // Not `release`: that name is taken (volume hand-back).
              const source = this;
              const releaseStore = () => {
                const closing = storesIn.get(source);
                if (!closing) return;
                closing.frames.length = 0;
                closing.reset();
                closing.buffer = null;
                for (const [url, thing] of sourceAt) if (thing === source) sourceAt.delete(url);
                storesIn.delete(source);
                if (newestStore === closing) newestStore = null;
              };
              source.addEventListener('sourceclose', releaseStore, { once: true });
            }
            storesIn.set(this, store);
            newestStore = store;
          } else if (low.startsWith('audio/')) {
            otherAudio = String(mime);
          }
        } catch (_) { /* the player carries on regardless */ }
        return buffer;
      });
    }
    for (const Buffer of [window.SourceBuffer, window.ManagedSourceBuffer]) {
      const proto = Buffer && Buffer.prototype;
      if (!proto) continue;
      if (Object.prototype.hasOwnProperty.call(proto, 'appendBuffer')) {
        wrap(proto, 'appendBuffer', original => function (data) {
          try {
            const store = storeOf.get(this);
            if (store && data) {
              const bytes = ArrayBuffer.isView(data)
                ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
              store.feed(bytes, Number(this.timestampOffset) || 0);
            }
          } catch (error) { noteError('reading the stream', error); }
          return original.apply(this, arguments);
        });
      }
      if (Object.prototype.hasOwnProperty.call(proto, 'abort')) {
        wrap(proto, 'abort', original => function () {
          const store = storeOf.get(this);
          if (store) store.reset();
          return original.apply(this, arguments);
        });
      }
    }
    if (window.URL && typeof URL.createObjectURL === 'function') {
      wrap(URL, 'createObjectURL', original => function (thing) {
        const url = original.apply(this, arguments);
        try { if (storesIn.has(thing) || (window.MediaSource && thing instanceof window.MediaSource)) sourceAt.set(url, thing); }
        catch (_) { /* not a media source */ }
        return url;
      });
    }
  }

  function storeFor(media) {
    try {
      if (media.srcObject && storesIn.has(media.srcObject)) return storesIn.get(media.srcObject);
      const source = sourceAt.get(media.currentSrc || media.src);
      if (source && storesIn.has(source)) return storesIn.get(source);
    } catch (_) { /* fall through */ }
    return newestStore;
  }

  /* rebuild: decoding and playing in step with the picture */

  const AHEAD_S = 12;       // decoded beyond the playhead (5.0: 6)
  const CHUNK_S = 1;        // queued chunk length
  const FIRST_CHUNK_S = 0.3; // shorter after a jump, to start sooner
  const DRIFT_S = 0.08;     // re-align beyond this drift
  const STARVED_MS = 5000;  // starved this long: give the sound back
  const rebuilds = new WeakMap(); // element -> its rebuilder

  function rebuildSource(media) {
    if (typeof window.AudioDecoder !== 'function' || typeof window.EncodedAudioChunk !== 'function') {
      throw new Error('this browser gives extensions no audio decoder (WebCodecs)');
    }
    if (!patchable) throw new Error("this browser won't let the video's own sound be turned off");
    const rb = {
      media, out: engine.createGain(), store: null, decoder: null, key: '', run: 0,
      fed: null, from: 0, next: null, parts: [], ready: [], anchor: null, off: 0, stretch: 1, stretcher: null,
      failed: '', starved: 0, drift: 0, lineUps: 0, timer: 0
    };
    rebuilds.set(media, rb);
    for (const type of ['seeking', 'emptied']) media.addEventListener(type, () => { restart(rb); pump(rb); });
    for (const type of ['seeked', 'play', 'playing', 'pause', 'waiting', 'ratechange', 'canplay']) {
      media.addEventListener(type, () => pump(rb));
    }
    rb.timer = setInterval(() => pump(rb), 200);
    pump(rb);
    return rb.out;
  }

  // Stops the scheduled sound. Each run plays through its own fade gain: stopping fades it out over
  // RB_FADE_S first, because a hard stop mid-wave clicks (seeks, pauses, re-aligns, a new MediaSource).
  const RB_FADE_S = 0.015;
  function stopNodes(rb) {
    const fade = rb.fade;
    rb.fade = null;
    rb.anchor = null;
    const now = engine.currentTime;
    const end = now + RB_FADE_S;
    let faded = false;
    if (fade) {
      try {
        fade.gain.cancelScheduledValues(now);
        fade.gain.setValueAtTime(fade.gain.value, now);
        fade.gain.linearRampToValueAtTime(0, end);
        faded = true;
      } catch (_) { /* no automation: stops at once, as before */ }
    }
    for (const chunk of rb.ready) {
      if (!chunk.node) continue;
      const node = chunk.node;
      chunk.node = null;
      node.onended = () => { try { node.disconnect(); } catch (_) { /* already apart */ } };
      try { node.stop(faded ? end : 0); } catch (_) { try { node.disconnect(); } catch (__) { /* already apart */ } }
    }
    if (fade) setTimeout(() => { try { fade.disconnect(); } catch (_) { /* already apart */ } }, RB_FADE_S * 1000 + 100);
  }

  function restart(rb) {
    stopNodes(rb);
    rb.run++; // anything the decoder still hands back belongs to the old run
    rb.ready = [];
    rb.parts = [];
    rb.fed = null;
    rb.next = null;
    try { if (rb.decoder && rb.decoder.state === 'configured') rb.decoder.reset(); } catch (_) { /* rebuilt below */ }
    rb.key = '';
    rb.stretcher = null;
  }

  // Give up: hand the sound back to the element.
  function abandon(rb, why) {
    if (rb.failed) return;
    rb.failed = why;
    engineError = ('rebuild - ' + why).slice(0, 200);
    stopNodes(rb);
    clearInterval(rb.timer);
    try { if (rb.decoder && rb.decoder.state !== 'closed') rb.decoder.close(); } catch (_) { /* gone already */ }
    unsilence(rb.media);
  }

  /* rebuild: changing speed without changing pitch */

  // WSOLA: overlapping windows taken at the new pace, each nudged to match the last so joins don't warble.
  const WINDOW = 2048;        // samples per window, about 46 ms
  const HOP = WINDOW / 2;     // windows overlap by half
  const REACH = 512;          // how far a window may be nudged, about 12 ms
  const hann = new Float32Array(WINDOW);
  for (let n = 0; n < WINDOW; n++) hann[n] = 0.5 - 0.5 * Math.cos(2 * Math.PI * n / WINDOW);

  // `speed`: times normal; `start`: media time of the first sample.
  function makeStretcher(speed, rate, channels, start) {
    let held = []; // input not yet used up, one array per channel
    for (let c = 0; c < channels; c++) held.push(new Float32Array(0));
    let base = 0;     // position in the whole input of held[.][0]
    let count = 0;    // windows written so far
    let last = 0;     // where in the input the last window was taken from
    let written = 0;  // output samples produced so far
    const tail = [];  // second half of the last window, waiting for the next to overlap it
    for (let c = 0; c < channels; c++) tail.push(new Float32Array(HOP));

    // How well input at `a` matches input at `b` (HOP long).
    function likeness(a, b) {
      const x = held[0];
      const y = channels > 1 ? held[1] : held[0];
      let dot = 0;
      let power = 1e-9;
      for (let n = 0; n < HOP; n += 4) {
        const u = x[a + n] + y[a + n];
        const v = x[b + n] + y[b + n];
        dot += u * v;
        power += u * u;
      }
      return dot / Math.sqrt(power);
    }

    return {
      rate, channels, speed,
      // Add decoded sound; returns newly complete stretched sound, or null.
      push(planes) {
        for (let c = 0; c < channels; c++) {
          const joined = new Float32Array(held[c].length + planes[c].length);
          joined.set(held[c], 0);
          joined.set(planes[c], held[c].length);
          held[c] = joined;
        }
        const have = base + held[0].length;
        const pieces = [];
        const startedAt = written;
        for (;;) {
          const ideal = Math.round(count * HOP * speed);
          let from = ideal;
          if (count === 0) {
            from = 0;
          } else {
            const lowest = Math.max(base, ideal - REACH);
            const highest = ideal + REACH;
            const follow = last + HOP; // what would follow the last window if nothing had been skipped
            if (highest + WINDOW > have || follow + HOP > have) break; // wait for more sound
            if (follow >= base) {
              let best = -Infinity;
              for (let at = lowest; at <= highest; at += 2) {
                const score = likeness(at - base, follow - base);
                if (score > best) { best = score; from = at; }
              }
            }
          }
          if (from + WINDOW > have) break;
          const piece = [];
          for (let c = 0; c < channels; c++) {
            const out = new Float32Array(HOP);
            const x = held[c];
            const o = from - base;
            for (let n = 0; n < HOP; n++) {
              out[n] = tail[c][n] + x[o + n] * hann[n];
              tail[c][n] = x[o + HOP + n] * hann[HOP + n];
            }
            piece.push(out);
          }
          pieces.push(piece);
          written += HOP;
          last = from;
          count++;
          const keep = Math.min(last + HOP, Math.round(count * HOP * speed) - REACH);
          if (keep > base) {
            for (let c = 0; c < channels; c++) held[c] = held[c].slice(keep - base);
            base = keep;
          }
        }
        if (!pieces.length) return null;
        const frames = pieces.length * HOP;
        const joined = [];
        for (let c = 0; c < channels; c++) {
          const all = new Float32Array(frames);
          pieces.forEach((piece, i) => all.set(piece[c], i * HOP));
          joined.push(all);
        }
        return { planes: joined, frames, t: start + startedAt * speed / rate };
      }
    };
  }

  function durationOf(parts) {
    let seconds = 0;
    for (const part of parts) seconds += part.frames / part.rate;
    return seconds;
  }

  function closeChunk(rb) {
    const parts = rb.parts;
    if (!parts.length) return;
    rb.parts = [];
    let total = 0;
    for (const part of parts) total += part.frames;
    const channels = parts[0].planes.length;
    const buffer = engine.createBuffer(channels, total, parts[0].rate);
    let at = 0;
    for (const part of parts) {
      for (let c = 0; c < channels; c++) buffer.getChannelData(c).set(part.planes[c], at);
      at += part.frames;
    }
    // Stretched sound is time-compressed, so its video-time length is `stretch` times longer.
    const stretch = parts[0].stretch || 1;
    rb.ready.push({ t: parts[0].t, dur: total / parts[0].rate * stretch, buffer, node: null, stretch });
  }

  function takeDecoded(rb, data) {
    const frames = data.numberOfFrames;
    const rate = data.sampleRate;
    const channels = data.numberOfChannels;
    // Within a run pieces follow on exactly; only the first uses its timestamp.
    const t = rb.next === null ? data.timestamp / 1e6 : rb.next;
    rb.next = t + frames / rate;
    if (rb.next <= rb.from - 1e-4) return; // lead-in before the playhead: only there to warm the decoder up
    const first = rb.parts[0];
    if (first && (first.rate !== rate || first.planes.length !== channels)) closeChunk(rb);
    const planes = [];
    for (let c = 0; c < channels; c++) {
      const plane = new Float32Array(frames);
      data.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
      planes.push(plane);
    }
    if (rb.stretch !== 1) {
      // Pitch correction: stretch to the playing speed here, keeping normal pitch.
      if (!rb.stretcher || rb.stretcher.rate !== rate || rb.stretcher.channels !== channels) {
        closeChunk(rb);
        rb.stretcher = makeStretcher(rb.stretch, rate, channels, t);
      }
      const done = rb.stretcher.push(planes);
      if (!done) return;
      rb.parts.push({ t: done.t, frames: done.frames, rate, planes: done.planes, stretch: rb.stretch });
    } else {
      rb.parts.push({ t, frames, rate, planes });
    }
    const enough = rb.ready.length || rb.anchor ? CHUNK_S : FIRST_CHUNK_S;
    if (durationOf(rb.parts) >= enough) {
      closeChunk(rb);
      if (!rb.anchor) setTimeout(() => pump(rb), 0); // something to play at last: don't wait for the next tick
    }
  }

  function readyDecoder(rb, config) {
    const key = config.codec + '/' + config.rate + '/' + config.channels + '/' + Array.from(config.setup).join('.');
    if (rb.decoder && rb.key === key && rb.decoder.state === 'configured') return;
    try { if (rb.decoder && rb.decoder.state !== 'closed') rb.decoder.close(); } catch (_) { /* gone already */ }
    const run = rb.run;
    rb.decoder = new window.AudioDecoder({
      output: data => {
        try { if (run === rb.run && !rb.failed) takeDecoded(rb, data); }
        catch (error) { abandon(rb, 'reading decoded sound: ' + (error && error.message)); }
        finally { try { data.close(); } catch (_) { /* nothing to free */ } }
      },
      error: error => { if (run === rb.run) abandon(rb, 'decoder: ' + (error && error.message)); }
    });
    rb.decoder.configure({
      codec: config.codec, sampleRate: config.rate || 44100,
      numberOfChannels: config.channels || 2, description: config.setup
    });
    rb.key = key;
  }

  function frameAt(frames, time) {
    let lo = 0;
    let hi = frames.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].t <= time) lo = mid + 1; else hi = mid;
    }
    return Math.max(0, lo - 1);
  }

  function schedule(rb, chunk) {
    const anchor = rb.anchor;
    const rate = anchor.rate;
    let when = anchor.ctx + (chunk.t - anchor.media) / rate;
    const end = when + chunk.dur / rate;
    const now = engine.currentTime;
    if (end <= now) return;
    let offset = 0;
    // Stretched sound plays at natural rate; the rest is read out faster or slower, pitch and all.
    const readout = rate / chunk.stretch;
    if (when < now) {
      offset = (now - when) * readout;
      when = now;
    }
    const node = engine.createBufferSource();
    node.buffer = chunk.buffer;
    node.playbackRate.value = readout;
    node.connect(rb.fade || rb.out);
    node.start(when, offset);
    chunk.node = node;
  }

  function pump(rb) {
    if (rb.failed) return;
    if (rb.busy) { rb.again = true; return; } // busy: go round once more after
    rb.busy = true;
    try {
      pumpOnce(rb);
    } finally {
      rb.busy = false;
    }
    if (rb.again) {
      rb.again = false;
      pump(rb);
    }
  }

  function pumpOnce(rb) {
    try {
      const media = rb.media;
      const store = storeFor(media);
      if (store !== rb.store) {
        restart(rb);
        rb.store = store;
      }
      const now = media.currentTime;
      const playing = !media.paused && !media.seeking && !(media.readyState < 3) && engine.state === 'running';

      if (store && store.blocked) { abandon(rb, store.blocked); return; }
      // Nothing to process: stand by; the element plays its own sound.
      if (!wantsEngine()) {
        if (rb.anchor || rb.ready.length || rb.fed !== null) restart(rb);
        if (levelNode.get(media) === rb.out) unsilence(media);
        rb.resting = true;
        rb.starved = 0;
        return;
      }
      rb.resting = false;
      // Pitch correction stretches while decoding; a speed or switch change restarts.
      const pace = media.playbackRate || 1;
      const stretch = settings.pitchCorrection && Math.abs(pace - 1) > 0.001 ? pace : 1;
      if (stretch !== rb.stretch) {
        restart(rb);
        rb.stretch = stretch;
      }
      // Playhead left the prepared stretch (a jump without seeking): restart.
      if (rb.fed !== null && (now < rb.from - 0.5 || now > rb.fed + 0.5)) restart(rb);
      if (store && store.config && store.config.setup) {
        readyDecoder(rb, store.config);
        const frames = store.frames;
        let i;
        if (rb.fed === null) {
          rb.from = now;
          rb.next = null;
          i = Math.max(0, frameAt(frames, now) - 2); // two frames early, to warm the decoder up
        } else {
          i = frameAt(frames, rb.fed - 1e-4);
          if (frames[i] && frames[i].t < rb.fed - 1e-4) i++;
        }
        // Only ever feed frames that follow on without a hole.
        while (i < frames.length && frames[i].t < now + AHEAD_S && rb.decoder.decodeQueueSize < 40) {
          const frame = frames[i];
          if (rb.fed !== null && frame.t - rb.fed > 0.05) break; // the next stretch hasn't been downloaded yet
          if (rb.fed === null && frame.t > now + 0.05) break;    // nothing at the playhead yet
          rb.decoder.decode(new window.EncodedAudioChunk({
            type: 'key', timestamp: Math.round(frame.t * 1e6), duration: Math.round(frame.d * 1e6), data: frame.data
          }));
          rb.fed = frame.t + frame.d;
          i++;
        }
        // Nothing more to decode now: flush the part-filled chunk.
        if (rb.parts.length && rb.decoder.decodeQueueSize === 0 && (i >= frames.length || frames[i].t >= now + AHEAD_S)) closeChunk(rb);
      }

      while (rb.ready.length && rb.ready[0].t + rb.ready[0].dur < now - 0.5) {
        const old = rb.ready.shift();
        if (old.node) { try { old.node.disconnect(); } catch (_) { /* already apart */ } }
      }

      if (!playing) {
        if (rb.anchor) stopNodes(rb);
        rb.starved = 0;
        return;
      }
      const rate = media.playbackRate || 1;
      if (rb.anchor) {
        const expected = rb.anchor.media + (engine.currentTime - rb.anchor.ctx) * rb.anchor.rate;
        rb.drift = now - expected;
        if (rate !== rb.anchor.rate) {
          stopNodes(rb);
        } else if (Math.abs(rb.drift) > DRIFT_S) {
          if (++rb.off >= 2) { stopNodes(rb); rb.lineUps++; }
        } else {
          rb.off = 0;
        }
      }
      if (!rb.anchor) {
        const covering = rb.ready.some(chunk => chunk.t <= now + 0.02 && chunk.t + chunk.dur > now);
        if (!covering) {
          // Picture moving, nothing to play: soon give the element its sound back.
          if (!rb.starved) rb.starved = Date.now();
          else if (Date.now() - rb.starved > STARVED_MS) {
            abandon(rb, !store ? (otherAudio ? "can't read this audio format (" + otherAudio + ')' : 'never saw the audio stream: reload the tab')
              : !store.config || !store.config.setup ? 'never saw the start of the audio stream: reload the tab'
              : 'no sound decoded at the playhead');
          }
          return;
        }
        // Silence the element only now, so there is no gap.
        takeSound(media, rb.out);
        rb.anchor = { ctx: engine.currentTime, media: now, rate };
        // A fresh fade gain per run, rising from silence over RB_FADE_S so the start doesn't click either.
        rb.fade = engine.createGain();
        rb.fade.connect(rb.out);
        try {
          rb.fade.gain.setValueAtTime(0, engine.currentTime);
          rb.fade.gain.linearRampToValueAtTime(1, engine.currentTime + RB_FADE_S);
        } catch (_) { rb.fade.gain.value = 1; }
        rb.off = 0;
        rb.drift = 0;
      }
      rb.starved = 0;
      for (const chunk of rb.ready) if (!chunk.node) schedule(rb, chunk);
    } catch (error) {
      abandon(rb, (error && error.message) || String(error));
    }
  }

  // The same facts as figures, for the popup's layout.
  function pathFigures(media) {
    if (audioPath !== 'rebuild') return null;
    const rb = rebuilds.get(media);
    const store = rb ? rb.store : storeFor(media);
    const figures = { frames: store ? store.frames.length : 0, state: 'not started', why: '' };
    let held = 0;
    if (store) for (const frame of store.frames) held += frame.d;
    figures.held = Math.round(held * 10) / 10;
    figures.buffered = store && store.buffer ? Math.round(bufferedSeconds(store.buffer) * 10) / 10 : 0;
    figures.ranges = store && store.buffer ? (rangesOf(store.buffer) || []).length : 0;
    if (!rb) return figures;
    if (rb.failed) { figures.state = 'stopped'; figures.why = rb.failed; return figures; }
    if (rb.resting) { figures.state = 'standing by'; return figures; }
    const ahead = decodedAhead(media);
    figures.decoded = Math.round((ahead === null ? 0 : ahead) * 10) / 10;
    figures.state = rb.anchor ? 'playing' : 'not playing';
    figures.off = Math.round(rb.drift * 1000);
    figures.lineUps = rb.lineUps;
    return figures;
  }

  /* ------------- changing the speed from the page: Option + scroll or arrows ------------- */

  // Browsers never report scrolling over a toolbar icon, so speed keys live on the page:
  //   Option (Alt) + scroll over the player   faster / slower
  //   Option (Alt) + Up / Down                faster / slower
  //   Option (Alt) + 0                        back to 1x
  const SPEED_STEP = 0.05;
  const SPEED_MIN = 0.25;
  const SPEED_MAX = 3;
  let speedFlashUntil = 0; // show the speed line briefly after a change, even at 1x

  function nudgeSpeed(steps, reset) {
    if (settings.unity) return; // Purist keeps speed out of it
    const moved = Math.min(SPEED_MAX, Math.max(SPEED_MIN, settings.speed + steps * SPEED_STEP));
    const next = reset ? 1 : Math.round(moved * 100) / 100;
    speedFlashUntil = Date.now() + 1500;
    setTimeout(refreshBadge, 1600);
    if (next !== settings.speed) {
      settings.speed = next;
      everyMedia().forEach(media => applySpeed(media, true));
      // bridge.js saves it.
      const el = rootEl();
      if (el) {
        el.setAttribute('data-yta-speed-request', String(next));
        document.dispatchEvent(new Event('yta-speed-request'));
      }
    }
    refreshBadge();
  }

  let wheelTravel = 0;
  let lastWheel = null;
  function onWheel(event, canBlock) {
    if (event === lastWheel) return;
    if (!event.altKey || event.ctrlKey || event.metaKey) return;
    // YouTube: only over the player, so the page still scrolls.
    if (SITE === 'youtube') {
      const target = event.target;
      if (!(target && typeof target.closest === 'function' && target.closest(PLAYER))) return;
    }
    lastWheel = event;
    if (canBlock) {
      event.preventDefault();
      event.stopPropagation();
    }
    // Trackpads send many small movements: add them up into whole notches.
    const delta = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY;
    if (delta * wheelTravel < 0) wheelTravel = 0; // changed direction: start counting afresh
    wheelTravel += delta;
    const notches = Math.trunc(wheelTravel / 40);
    if (!notches) return;
    wheelTravel -= notches * 40;
    nudgeSpeed(-notches, false); // scroll up = faster
  }

  // Non-passive wheel listeners delay every scroll, so attach one only while Option (Alt) is held.
  const blockingWheel = event => onWheel(event, true);
  const BLOCKING = { capture: true, passive: false };
  let armed = false;
  function arm() {
    if (armed) return;
    armed = true;
    document.addEventListener('wheel', blockingWheel, BLOCKING);
  }
  function disarm() {
    if (!armed) return;
    armed = false;
    document.removeEventListener('wheel', blockingWheel, BLOCKING);
  }
  document.addEventListener('wheel', event => {
    if (!event.altKey) { disarm(); return; }
    if (armed) return;      // the blocking listener handles it
    arm();                  // Option went down unseen: catch up from here
    onWheel(event, false);
  }, { capture: true, passive: true });
  document.addEventListener('keyup', event => {
    if (event.key === 'Alt') disarm();
  }, true);
  window.addEventListener('blur', disarm);

  document.addEventListener('keydown', event => {
    if (event.key === 'Alt') arm();
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || ''))) return;
    if (event.code === 'ArrowUp') nudgeSpeed(1, false);
    else if (event.code === 'ArrowDown') nudgeSpeed(-1, false);
    else if (event.code === 'Digit0') nudgeSpeed(0, true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  /* ------------------- on-player readout: codec and attenuation ------------------- */

  // e.g. audio/mp4; codecs="mp4a.40.2" -> AAC-LC
  function codecName(mime) {
    if (!mime) return '';
    const match = /codecs\s*=\s*"?([^";]+)/i.exec(mime);
    const id = (match ? match[1] : mime).split(',')[0].trim();
    const low = id.toLowerCase();
    const names = [
      ['mp4a.40.29', 'HE-AAC v2'], ['mp4a.40.5', 'HE-AAC'], ['mp4a.40.2', 'AAC-LC'], ['mp4a', 'AAC'],
      ['opus', 'Opus'], ['vorbis', 'Vorbis'], ['ec-3', 'E-AC-3'], ['ac-3', 'AC-3'], ['flac', 'FLAC'],
      ['av01', 'AV1'], ['vp09', 'VP9'], ['vp9', 'VP9'], ['vp8', 'VP8'],
      ['avc1', 'H.264'], ['avc3', 'H.264'], ['hev1', 'HEVC'], ['hvc1', 'HEVC']
    ];
    for (const [prefix, name] of names) if (low.startsWith(prefix)) return name;
    return id;
  }

  // All 0..1: real = played, youtube = asked for, user = slider (may be null).
  function levels(media) {
    const real = patchable ? rawGet(media) : media.volume;
    const youtube = patchable && managing() && requested.has(media)
      ? requested.get(media) : real;
    return { real, youtube, user: sliderLevel(media) };
  }

  let badge = null;

  function badgeText(media) {
    const lines = [];
    if (settings.showCodec) {
      const found = [codecName(opened.audio), codecName(opened.video)].filter(Boolean).join(' / ');
      lines.push('Codec  ' + (found || 'unknown (reload the page)'));
    }
    // True output level, as in the popup.
    listen(media);
    const works = !deaf(media);
    if (settings.showAttenuation) {
      const real = levels(media).real;
      let text;
      if (media.muted || !(real > 0)) text = 'muted';
      else {
        const engineOn = works && wantsEngine() && padded.has(media);
        const total = 20 * Math.log10(real) +
          (engineOn ? appliedPad(media) + (effBeef() === 'off' ? 0 : -beefRoomDb()) - guardDb(media) : 0);
        text = Math.abs(total) < 0.05 ? '0 dB, full level' : (total > 0 ? '+' : '\u2212') + Math.abs(total).toFixed(1) + ' dB';
      }
      // Purist: the level alone (nothing else runs).
      if (settings.unity && patchable) lines.push('Purist  ' + text);
      else lines.push('Attenuation  ' + text + (settings.trueVolume && patchable ? ', bypassed' : ''));
    }
    if (works && settings.showAttenuation && padded.has(media)) { // the effects running on this element
      const signed = db => (db > 0 ? '+' : '\u2212') + Math.abs(db) + ' dB';
      if (effPad() !== 0) {
        const applied = appliedPad(media);
        lines.push('Gain  ' + (applied < settings.pad - 0.05 ? applied.toFixed(1) + ' dB of ' + signed(settings.pad) : signed(settings.pad)));
      }
      if (effFeed() !== 'off') lines.push('Crossfeed  ' + effFeed());
      if (effTube() !== 'off') {
        const named = { tape: 'Tape', vinyl: 'Vinyl' }[effTube()] || effTube().toUpperCase();
        lines.push('Harmonics  ' + named + (settings.tube.drive ? ', drive +' + settings.tube.drive + ' dB' : ''));
      }
      if (effSat()) lines.push('Saturator  ' + settings.sat.mode);
      if (effBeef() !== 'off') lines.push('B-Mode  ' + signed(settings.beefDb) + ' at ' + effBeef() + ' Hz');
    }
    if (settings.showAttenuation && guardDb(media) >= 0.1) {
      lines.push('Peak guard  \u2212' + guardDb(media).toFixed(1) + ' dB');
    }
    if (settings.showBuffer) {
      const ahead = bufferAhead(media);
      const own = decodedAhead(media);
      lines.push('Buffer  ' + ahead.toFixed(ahead < 10 ? 1 : 0) + ' s' + (own === null ? '' : ', ' + own.toFixed(1) + ' s decoded'));
    }
    const flashing = Date.now() < speedFlashUntil;
    if (flashing || (settings.showSpeed && Math.abs(media.playbackRate - 1) > 0.001)) {
      const pitch = pitchOf(media);
      lines.push('Speed  ' + (Math.round(media.playbackRate * 100) / 100) + '\u00d7' +
        (pitch === null ? '' : pitch ? ', pitch corrected' : ', pitch follows speed'));
    }
    return lines.join('\n');
  }

  let badgeFloating = null;

  function refreshBadge() {
    try {
      if (document.hidden) return; // nobody is looking; caught up when the tab is shown again
      const wanted = settings.showCodec || settings.showAttenuation || settings.showSpeed || settings.showBuffer ||
        Date.now() < speedFlashUntil;
      const media = wanted ? currentMedia() : null;
      // On YouTube the readout sits on the video; elsewhere it floats above the player bar.
      let host = null;
      let floating = false;
      if (media) {
        host = typeof media.closest === 'function' ? media.closest(PLAYER) : null;
        if (!host && SITE === 'youtube') host = media.parentElement;
        if (!host && SITE !== 'youtube' && document.body) {
          host = document.body;
          floating = true;
        }
      }
      const wantedText = host ? badgeText(media) : '';
      if (!host || !wantedText) {
        if (badge && badge.parentNode) badge.remove();
        return;
      }
      if (!badge) {
        badge = document.createElement('div');
        badge.setAttribute('data-yta-badge', '');
        badge.style.cssText = 'position:absolute;top:8px;left:8px;z-index:60;pointer-events:none;' +
          'white-space:pre;font:500 12px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
          'font-variant-numeric:tabular-nums;color:#fff;background:rgba(0,0,0,.62);' +
          'padding:4px 8px;border-radius:4px;letter-spacing:.01em;';
      }
      if (badgeFloating !== floating) { // restyle only when the placement changes
        badgeFloating = floating;
        badge.style.position = floating ? 'fixed' : 'absolute';
        badge.style.top = floating ? 'auto' : '8px';
        badge.style.left = floating ? 'auto' : '8px';
        badge.style.right = floating ? '16px' : 'auto';
        badge.style.bottom = floating ? '104px' : 'auto';
      }
      if (badge.parentNode !== host) host.appendChild(badge);
      if (badge.textContent !== wantedText) badge.textContent = wantedText;
    } catch (_) { /* display only */ }
  }

  document.addEventListener('visibilitychange', refreshBadge);

  if (patchable && managing()) everyMedia().forEach(el => takeOver(el));
  everyMedia().forEach(follow);
})();
