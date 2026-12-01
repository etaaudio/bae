// SPDX-License-Identifier: MPL-2.0
// BAE. Copyright (C) 2026 ETA Audio LLC.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// page.js: runs in the page's own JavaScript world (YouTube or Spotify's web
// player), before the site's code.
// Written from scratch for this extension. No third-party code.
(() => {
  'use strict';

  // If the browser ignored "world": "MAIN" we are in the extension's world,
  // where none of this would have any effect.
  const ext = globalThis.browser || globalThis.chrome;
  if (ext && ext.runtime && ext.runtime.id) return;
  if (window.__baePage) return;
  window.__baePage = true; // Lyte sees this and merges codec picks with BAE's
  window.__ytaPage = true; // Lyte 1.6 and older stand down on this if BAE loads first

  /* ------------------------------ settings ------------------------------ */

  const rootEl = () => document.documentElement;

  // bridge.js publishes each switch as data-<name>="0|1" on <html>. Until it
  // has done so, fall back to the value remembered from the last page load.
  function readSwitch(name) {
    const el = rootEl();
    let value = el ? el.getAttribute('data-' + name) : null;
    if (value !== '0' && value !== '1') {
      try { value = localStorage.getItem(name); } catch (_) { value = null; }
    }
    return value !== '0';
  }

  // A numeric setting published the same way, e.g. data-yta-speed="1.25".
  function readNumber(name, fallback) {
    const el = rootEl();
    let value = el ? el.getAttribute('data-' + name) : null;
    if (value === null || value === '') {
      try { value = localStorage.getItem(name); } catch (_) { value = null; }
    }
    const n = parseFloat(value);
    return Number.isFinite(n) && n >= 0.25 && n <= 4 ? n : fallback;
  }

  // A text setting published the same way, e.g. data-yta-output="<device id>".
  function readText(name) {
    const el = rootEl();
    let value = el ? el.getAttribute('data-' + name) : null;
    if (value === null) {
      try { value = localStorage.getItem(name); } catch (_) { value = null; }
    }
    return typeof value === 'string' ? value : '';
  }

  // A setting that is one of a few named choices; anything else means 'auto'.
  function readChoice(name, allowed) {
    const value = readText(name);
    return allowed.includes(value) ? value : 'auto';
  }
  // A codec family id like 'flac' or 'h264'; anything else means Auto.
  const readCodec = name => (/^[a-z0-9.-]{1,16}$/.test(readText(name)) ? readText(name) : 'auto');
  // Lyte on the page too: Purist is shared (the two bridges keep it in step),
  // and per codec, whichever extension picked one applies, Lyte's if both did.
  const lyteHere = () => window.__lytePage === true;
  const lytePick = name => {
    const value = lyteHere() && rootEl() ? rootEl().getAttribute('data-' + name) : null;
    return /^[a-z0-9.-]{1,16}$/.test(value || '') ? value : 'auto';
  };
  const mergedCodec = (mine, lytes) => (lytePick(lytes) !== 'auto' ? lytePick(lytes) : readCodec(mine));

  // Which player this is. The codec choice and the attenuation bypass are
  // YouTube-specific; codec readout, speed and output work on both.
  const HOST = (typeof location !== 'undefined' && location.hostname) || '';
  const SITE = /(^|\.)youtube(-nocookie)?\.com$/.test(HOST) ? 'youtube'
    : /(^|\.)spotify\.com$/.test(HOST) ? 'spotify' : 'other';

  // A switch that is off unless it has been turned on.
  function readOff(name) {
    const el = rootEl();
    let value = el ? el.getAttribute('data-' + name) : null;
    if (value !== '0' && value !== '1') {
      try { value = localStorage.getItem(name); } catch (_) { value = null; }
    }
    return value === '1';
  }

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

  // Which way the sound is brought into the audio engine (see "other ways of
  // getting at the sound", further down). Read once, when the page loads.
  const PATH_CHOICES = ['capture', 'rebuild'];
  const audioPath = (() => {
    const value = readChoice('yta-path', PATH_CHOICES);
    return value === 'auto' ? 'tap' : value;
  })();
  // The rebuild path decodes the audio itself, and AAC is the format it reads.
  // So on that path YouTube is asked for AAC whatever the codec picker says;
  // otherwise it may send Opus and there would be nothing to work with.
  const audioChoice = () => (audioPath === 'rebuild' ? 'aac' : settings.audioCodec);

  function markAlive() {
    const el = rootEl();
    if (el) el.setAttribute('data-yta-page', '1');
  }
  markAlive();

  // Replace owner[name] with a wrapper built around the original function.
  function wrap(owner, name, build) {
    if (!owner || typeof owner[name] !== 'function') return;
    owner[name] = build(owner[name]);
  }

  const wanted = kind => (kind === 'audio' ? audioChoice() : settings.videoCodec);

  /* ------------- codecs: what the site offers, what the browser plays, forcing one ------------- */

  // Players ask the browser which formats it can play and pick from the
  // answers. Every question is noted here (what the site offers), every codec
  // below is asked of the browser directly (what it plays), and with a codec
  // forced every other family is answered "no", so the player has to use it.
  // [family, name, pattern on the codec id, a type to ask the browser about]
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

  // The families a type names, e.g. 'video/mp4; codecs="avc1.64, mp4a.40.2"'
  // gives h264 (video) and aac (audio). A codec not in the table keeps its own
  // prefix as its family, so it can still be listed and forced.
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

  // The browser's own answers, taken before anything below changes them.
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

  // family -> whether the browser said yes to it at least once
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

  // Sample rate and bit depth come from the header segment the player hands
  // the browser (MP4 or WebM). Lossy codecs have no bit depth; FLAC, ALAC and
  // PCM carry the real one.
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
    { // MP3: skip an ID3 tag, then read the first frame header (MPEG-1 or 2 layer III)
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
        if (b[i] !== 0xe1) continue; // the Audio element; its settings follow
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
    const frma = findBox(b, 'frma', e + 36, stop); // encrypted: the real format is named here
    const entry = boxTag(b, e + 4) === 'enca' && frma > 0 ? boxTag(b, frma + 4) : boxTag(b, e + 4);
    into.id = (familiesOf('audio/mp4; codecs="' + entry.toLowerCase() + '"')[0] || {}).id;
    return true;
  }

  // Bit rate, measured: the bytes of each audio segment over the seconds it adds.
  function bufferedSeconds(buffer) {
    let total = 0;
    try { const r = buffer.buffered; for (let i = 0; i < r.length; i++) total += r.end(i) - r.start(i); } catch (_) { /* gone */ }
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
          // A header segment that turns out to be audio marks its buffer as audio.
          if (kind !== 'video' && readFormat(data)) kinds.set(this, 'audio');
          if (kinds.get(this) === 'audio') measure(this, data);
        } catch (_) { /* never get in the player's way */ }
        return original.apply(this, arguments);
      });
    }
  }

  // Fetch part of a URL the player is already using and read a header from it.
  function readUrl(url, range, info, then) {
    return fetch(url, { headers: { Range: range || 'bytes=0-65535' } }).then(r => {
      if (!r.ok) return;
      return r.arrayBuffer().then(data => then(data, r));
    }).catch(() => (BCBITS.test(url) ? readViaExtension(url, then) : null)); // otherwise refused: say what is known without it
  }
  // Safari can't add the CORS header (cors.json), so the page can't read a
  // Bandcamp file's header. The extension can, with bcbits.com allowed: the
  // bridge asks the background script for the first 64 KB.
  const BCBITS = /^https:\/\/[^/]+\.bcbits\.com\//;
  function readViaExtension(url, then) {
    const id = 'yta-head-' + Math.random().toString(36).slice(2);
    document.addEventListener(id, event => {
      try {
        const reply = JSON.parse(event.detail);
        if (!reply || !reply.b64) return;
        const data = Uint8Array.from(atob(reply.b64), c => c.charCodeAt(0)).buffer;
        then(data, { headers: { get: name => (/content-range/i.test(name) ? reply.range : null) } });
      } catch (_) { /* nothing readable */ }
    }, { once: true });
    document.dispatchEvent(new CustomEvent('yta-head', { detail: JSON.stringify({ id, url }) }));
  }

  // HLS (a .m3u8 playlist, which Safari plays itself). The playlist lists each
  // version of the stream with its codecs and bit rate; the one playing is the
  // one nearest the measured bit rate, and its header segment (EXT-X-MAP)
  // gives the sample rate and bit depth.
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
      if (ids.size === 1) info.id = variants[0].id; // every version is the same codec
      return;
    }
    const map = /#EXT-X-MAP:(.*)/.exec(text); // a media playlist: read its header segment
    if (!map) return;
    const a = attrs(map[1]);
    const range = /^(\d+)(?:@(\d+))?$/.exec(a.BYTERANGE || '');
    const from = range ? Number(range[2] || 0) : 0;
    readUrl(new URL(a.URI, base).href, range ? 'bytes=' + from + '-' + (from + Number(range[1]) - 1) : '', info,
      data => readFormat(data, info));
  }
  // Once the bit rate is measured, settle which version is playing.
  function pickVariant(info, kbps) {
    if (!info.variants || info.picked || !kbps) return;
    const v = info.variants.reduce((a, b) => (Math.abs(b.bps / 1000 - kbps) < Math.abs(a.bps / 1000 - kbps) ? b : a));
    info.picked = v;
    if (v.id) info.id = v.id;
    readUrl(v.uri, 'bytes=0-262143', info, data => readPlaylist(new TextDecoder().decode(data), v.uri, info));
  }

  // A player that plays a plain file or an HLS playlist (no MediaSource) gets
  // the start of it fetched once, the same URL it is already playing, and the
  // header read from that. If the site's server refuses, the file extension
  // names the codec and there is no rate or bit depth.
  const EXT = { flac: 'flac', mp3: 'mp3', m4a: 'aac', mp4: 'aac', aac: 'aac', opus: 'opus', ogg: 'vorbis', wav: 'pcm' };
  const files = new Map(); // src -> { id, rate, bits, total, variants, picked }
  function plainFile(media) {
    const src = media && media.currentSrc;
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

  // Bit rate from the browser's own count of audio bytes decoded, for players
  // whose segments this can't see. Averaged since this first looked.
  const decoded = new WeakMap(); // media -> [bytes, playback seconds] at the first look
  function decodedKbps(media) {
    const bytes = media && media.webkitAudioDecodedByteCount;
    if (!bytes) return 0;
    const t = media.currentTime;
    const first = decoded.get(media);
    if (!first || t < first[1] || bytes < first[0]) { decoded.set(media, [bytes, t]); return 0; }
    return t - first[1] > 2 ? (bytes - first[0]) * 8 / (t - first[1]) / 1000 : 0;
  }

  // Everything the popup shows about codecs, for the media element playing now.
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
    // Where the format was read from, shown in the popup so a site this can't
    // read is easy to spot: the stream's segments, an HLS playlist, a plain
    // file, or nothing visible (a stream run from a worker or another frame).
    const handle = media && media.srcObject && /MediaSourceHandle/.test(String(media.srcObject.constructor && media.srcObject.constructor.name));
    const how = opened.audio ? 'stream' : file ? (file.variants || file.picked ? 'hls' : 'file')
      : handle || (media && /^blob:/.test(media.currentSrc || '')) ? 'hidden' : '';
    let audioId = file ? file.id : idOf(opened.audio, 'audio');
    // Nothing readable: name the codec the player must be using if only one is
    // possible (the one forced, or the only one it asked about and was told yes).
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
      audioName: audioId ? familyName('audio', audioId) : '', videoName: videoId ? familyName('video', videoId) : '',
      audioRate: from.rate,
      audioBits: /^(flac|alac|pcm)$/.test(audioId) ? from.bits : 0, // lossy codecs have no bit depth
      audioKbps: Math.round(kbps),
      choices: { audio: choices('audio'), video: choices('video') }
    };
  }

  /* ------------- true volume: the slider decides, not the loudness data ------------- */

  // YouTube writes (slider level x loudness factor) into the media element's
  // volume. We let it believe that value was stored, and store the slider
  // level instead.

  const mediaProto = HTMLMediaElement.prototype;
  const nativeVolume = Object.getOwnPropertyDescriptor(mediaProto, 'volume');
  const patchable = !!(nativeVolume && nativeVolume.get && nativeVolume.set && nativeVolume.configurable);
  const nativeGet = el => nativeVolume.get.call(el);
  const nativeSet = (el, value) => nativeVolume.set.call(el, value);
  // On two of the experimental audio paths BAE plays an element's sound
  // itself. The element is then kept silent, and the level it would have had
  // is kept here and applied to BAE's own output instead. Everything below
  // reads and writes "the element's level" through rawGet and rawSet, so the
  // rest of the volume handling neither knows nor cares which is the case.
  const silenced = new WeakMap();  // element -> the level it would be playing at
  const levelNode = new WeakMap(); // element -> the gain node carrying that level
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
  const settling = new WeakSet();    // elements with a follow-up level check pending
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

  // The level the user picked, 0..1, or null if this isn't a YouTube player
  // (or it isn't ready yet).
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

  // Two ways of managing the level, both at full level (the player's slider
  // and the site's normalization are ignored):
  //   bypass attenuation - full level, effects and speed still work
  //   Purist             - full level, and everything else off too
  const managing = () => settings.trueVolume || settings.unity;

  // The level to play at, or null when this element should be left alone.
  function targetLevel(el) {
    return managing() ? 1 : null;
  }

  // `target` is the level to play at when the caller has just worked it out.
  function apply(el, target) {
    if (!patchable || !managing() || !requested.has(el)) return;
    // Zero means mute or a fade to silence. Never override that.
    const level = requested.get(el) === 0 ? 0 : (target === undefined ? targetLevel(el) : target);
    if (level === null) {
      release(el); // nothing to enforce here: hand the volume back
      return;
    }
    if (Math.abs(rawGet(el) - level) > 0.001) rawSet(el, level);
  }

  // Start managing an element that already has a volume.
  function takeOver(el) {
    if (!requested.has(el)) {
      if (targetLevel(el) === null) return;
      requested.set(el, rawGet(el));
    }
    apply(el);
  }

  // Stop managing: put back the value YouTube wanted.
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
        // The player may update its level just after. One follow-up check per
        // element is enough, however many writes arrive in a burst (a fade).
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

  // The element the user is actually listening to. Muted ones (hover
  // previews, looping artwork) only count when nothing else is playing.
  let lastCurrent = null;
  function currentMedia() {
    // While the element found last time is still playing aloud, it is still
    // the answer, and the page doesn't need searching again.
    const last = lastCurrent;
    if (last && !last.paused && !last.muted && (last.isConnected || known.has(last))) return last;
    const all = everyMedia();
    lastCurrent = all.find(m => !m.paused && !m.muted) || all.find(m => !m.paused) ||
      all.find(m => requested.has(m)) || all[0] || null;
    return lastCurrent;
  }

  // Lyte's codec picks count too, so its changes are read here as well.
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
    const all = everyMedia(); // one search of the page serves everything below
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
      audioForced: audioChoice() !== settings.audioCodec ? audioChoice() : '',
      videoCodec: settings.videoCodec,
      audioOk: settings.audioCodec === 'auto' || forceable('audio', settings.audioCodec),
      videoOk: settings.videoCodec === 'auto' || forceable('video', settings.videoCodec),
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
      status.convReady = !!(padded.has(media) && padded.get(media).convolver);
      status.irLoaded = !!irBytes;
      status.order = settings.order.join(',');
      status.beef = settings.beef;
      status.beefDb = settings.beefDb;
      status.guard = effGuard() && padded.has(media) && padded.get(media).guarded;
      status.guardDb = Math.round(guardDb(media) * 10) / 10;
      status.padOn = padded.has(media);
      status.padState = engine ? engine.state : '';
      status.padCan = !!AudioEngine;
      status.path = audioPath;
      status.pathReport = pathReport(media);
      status.pathFigures = pathFigures(media);
      status.buffer = Math.round(bufferAhead(media) * 10) / 10;
      listen(media);
      status.padDeaf = deaf(media);
      status.padHeard = !!(padded.has(media) && padded.get(media).heard);
      // What each stage after the element's volume does to the level, in dB,
      // while the audio engine is actually carrying this element's sound.
      // Crossfeed leaves centred sound alone; this is what it takes off sound
      // panned hard to one side, where only the direct path carries it.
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

  // true: pitch stays put when the speed changes. false: pitch follows the
  // speed, like tape. null: this browser has no such control.
  function pitchOf(media) {
    for (const prop of PITCH_PROPS) if (prop in media) return !!media[prop];
    return null;
  }

  // Guard against a tug-of-war with the player: at most 20 corrections a second.
  let rateWindow = 0;
  let rateWrites = 0;

  // With the speed at 1x the player's own speed menu is left alone, unless
  // `force` says we are deliberately going back to 1x.
  // The speed actually wanted. The purist setting (0 dB bypass) switches the
  // speed and pitch controls off as well: 1x, pitch handling as the browser ships it.
  const effSpeed = () => (settings.unity ? 1 : settings.speed);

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
      // Only automatic corrections are rate-limited; a change the user made always applies.
      if (!force && ++rateWrites > 20) return;
      media.playbackRate = effSpeed();
    } catch (_) { /* this element can't be adjusted */ }
  }

  // While a speed is chosen here, the site's own writes to playbackRate are
  // replaced by it, so the player can't quietly reset it. At 1x they pass.
  const nativeRate = Object.getOwnPropertyDescriptor(mediaProto, 'playbackRate');
  if (nativeRate && nativeRate.get && nativeRate.set && nativeRate.configurable) {
    Object.defineProperty(mediaProto, 'playbackRate', {
      configurable: true,
      enumerable: nativeRate.enumerable,
      get: nativeRate.get, // reads go straight to the browser
      set(value) {
        const ours = effSpeed() !== 1 && this instanceof HTMLMediaElement;
        nativeRate.set.call(this, ours ? effSpeed() : value);
      }
    });
  }

  /* ----------------------------- audio output device ----------------------------- */

  // '' means the system output. Fails quietly when the device is unplugged
  // or the browser has no per-element output control. Once BAE's engine has
  // the sound, the engine is what plays it, so it is routed too.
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

  // Some players (Spotify's) keep their media element out of the document,
  // where neither a selector nor a document-level listener can reach it.
  // Anything that starts playing is noted here instead.
  const known = new Set();

  function everyMedia() {
    const all = new Set(mediaIn(document));
    for (const media of known) all.add(media);
    return Array.from(all);
  }

  function register(media) {
    if (known.has(media)) return;
    known.add(media);
    for (const type of ['playing', 'loadeddata', 'ratechange']) {
      media.addEventListener(type, () => {
        applySpeed(media, false);
        route(media);
      });
    }
    applySpeed(media, false);
    route(media);
    if (patchable && managing()) takeOver(media);
  }

  // Bandcamp streams from bcbits.com, which doesn't allow cross-origin reads,
  // so the audio engine would hear only silence. cors.json adds the header
  // (once the user allows Bandcamp, which asks for bcbits.com too), and the
  // element is asked to load cross-origin. Where that load fails (permission
  // declined, or Safari, which can't change response headers) it loads again
  // the ordinary way, and this tab stops asking: playing beats effects.
  // Bandcamp retries a failed load with a fresh URL, so the reload uses
  // whatever src is current, not the one that failed.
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
        }, { once: true });
      }
      srcProp.set.call(this, value);
    } });
  }

  wrap(mediaProto, 'play', original => function () {
    try { register(this); } catch (_) { /* not a media element */ }
    return original.apply(this, arguments);
  });

  for (const type of ['playing', 'loadeddata', 'ratechange']) {
    document.addEventListener(type, event => {
      if (!(event.target instanceof HTMLMediaElement)) return;
      applySpeed(event.target, false);
      route(event.target);
    }, true);
  }

  /* ------------- experimental: padded bits and crossfeed (audio engine) ------------- */

  // These need the sound to pass through the browser's audio engine:
  //   padded bits - gain above 0 dB, which a media element's volume can't do
  //   crossfeed   - a little of each channel, low-passed and slightly late,
  //                 mixed into the other, the way speakers reach both ears
  //   B-Mode      - a bass shelf
  // That reroutes the audio, so nothing is set up until one of them is asked
  // for, and once set up it lasts until the page reloads. Padded bits is never
  // saved: every page load starts at 0 dB. Crossfeed is an ordinary setting.
  const PAD_MAX_DB = 20;
  const FEED_CHOICES = ['light', 'medium', 'strong', 'custom', 'mono', 'resistor'];
  // How far below the direct sound the crossfed sound sits at low frequencies.
  const FEED_DB = { light: 9.5, medium: 6, strong: 4.5 };
  const FEED_CUTOFF_HZ = 700;
  const FEED_DELAY_S = 0.00028; // roughly the extra path to the far ear

  const AudioEngine = window.AudioContext || window.webkitAudioContext;
  let engine = null;
  const padded = new WeakMap(); // media element -> its processing chain
  const waiting = new Set();    // elements to reroute once the engine may run

  function readPad() {
    const el = rootEl();
    const db = parseFloat(el ? el.getAttribute('data-yta-pad') : '');
    return Number.isFinite(db) ? Math.min(PAD_MAX_DB, Math.max(-PAD_MAX_DB, db)) : 0; // gain either way, to bring the level to 0 dB
  }
  // A number published as text, kept to lo..hi; missing or junk gives fallback.
  const clampNum = (text, lo, hi, fallback) => {
    const n = Number(text);
    return text !== '' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  };
  // Custom crossfeed: the amount, cutoff and delay the presets fix, set by hand.
  const readFeedCustom = () => ({
    db: clampNum(readText('yta-feeddb'), 1, 15, 6),
    hz: clampNum(readText('yta-feedhz'), 300, 2000, FEED_CUTOFF_HZ),
    us: clampNum(readText('yta-feedus'), 100, 700, FEED_DELAY_S * 1e6),
    res: clampNum(readText('yta-feedres'), 0, 6, 6), // Resistor: log10 of the ohms between left and right
    src: clampNum(readText('yta-feedsrc'), -1, 3, 0) //   and of the source's output impedance
  });
  // Mono: both channels the same, (L+R)/2. Resistor: what a resistor between the
  // left and right wires lets through, src/(res+src), with no filter or delay.
  const feedDbOf = feed => (feed === 'custom' ? settings.feedCustom.db : feed === 'mono' ? 0
    : feed === 'resistor' ? 20 * Math.log10(1 + Math.pow(10, settings.feedCustom.res - settings.feedCustom.src)) : FEED_DB[feed]);
  const feedFlat = feed => feed === 'mono' || feed === 'resistor';

  // Convolution: the user's own impulse response (a WAV), run on the sound.
  //   mix      how much of the filtered sound is heard, the rest is the original
  //   trim     the filtered sound's level, in dB
  //   delay    the filtered sound held back, in seconds (reverbs)
  //   length   how much of the response to use; the cut is faded
  //   channels as in the file ('auto'), one side to both, or the sides swapped
  //   norm     the browser's own level matching for the response
  const readConv = () => ({
    on: readText('yta-conv') === '1',
    mix: clampNum(readText('yta-convmix'), 0, 100, 100) / 100,
    trim: clampNum(readText('yta-convtrim'), -24, 12, 0),
    delay: clampNum(readText('yta-convdelay'), 0, 50, 0) / 1000,
    length: clampNum(readText('yta-convlen'), 10, 100, 100) / 100,
    channels: readChoice('yta-convch', ['left', 'right', 'swap']),
    norm: readText('yta-convnorm') !== '0'
  });
  // Tube: a measured 300B transfer curve (tube.js, sent over by bridge.js) in a
  // WaveShaperNode, for its harmonics. Drive is the gain into the curve, taken
  // back out after it, so the level stays put and only the harmonics change:
  // gentle, mostly 2nd; past grid 0 V (full level at 0 dB drive), odd ones rise.
  // The curve covers grid swings of -span..span, so the input is scaled by 1/span.
  // Mix blends the curve with a straight line inside the curve itself: the 4x
  // oversampled shaper runs a few ms late, so a separate dry path would comb.
  let tubeCurves = null; // name -> array of 4097 points over grid swing -tubeSpan..tubeSpan
  let tubeSpan = 1;
  document.addEventListener('yta-tube-curves', event => {
    try {
      const got = JSON.parse(event.detail);
      tubeCurves = got.curves;
      tubeSpan = got.span > 0 ? got.span : 1;
    } catch (_) { tubeCurves = null; }
    retuneAll();
  });
  let tubeCustom = null; // the Custom curve, built by bridge.js from the user's five harmonic levels
  let tubeStamp = 0;     // bumps with each new Custom curve, so the shaper's curve is redrawn
  document.addEventListener('yta-tube-custom', event => {
    try { tubeCustom = JSON.parse(event.detail); } catch (_) { tubeCustom = null; }
    tubeStamp++;
    retuneAll();
  });
  const curveOf = name => (name === 'custom' ? tubeCustom : tubeCurves && tubeCurves[name]);
  document.dispatchEvent(new Event('yta-tube-query'));
  const readTube = () => ({
    curve: /^[a-z0-9]{2,8}$/.test(readText('yta-tube')) ? readText('yta-tube') : 'auto', // any tube in tube.js
    drive: clampNum(readText('yta-tubedrive'), 0, 5, 0), // past +5 dB it stops sounding like a tube and starts sounding broken
    mix: clampNum(readText('yta-tubemix'), 0, 100, 100) / 100
  });
  // The order the sound passes through the stages, any the user likes.
  const STAGES = ['beef', 'tube', 'feed', 'conv', 'pad', 'guard'];
  const readOrder = () => {
    const list = readText('yta-order').split(',');
    return list.length === STAGES.length && STAGES.every(stage => list.includes(stage)) ? list : STAGES.slice();
  };
  settings.feedCustom = readFeedCustom();
  settings.conv = readConv();
  settings.tube = readTube();
  settings.order = readOrder();

  // The impulse response arrives from bridge.js as base64 WAV bytes, and is
  // decoded by the engine once there is one (which also matches its rate).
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
  document.dispatchEvent(new Event('yta-ir-query')); // in case bridge.js sent it before this was listening
  function needIr() {
    if (!irBytes || irDecoded || irDecoding || !engine) return;
    irDecoding = true;
    const stamp = irStamp;
    Promise.resolve(engine.decodeAudioData(irBytes.slice(0)))
      .then(buffer => { if (stamp === irStamp) irDecoded = buffer; }, error => noteError('impulse response', error))
      .then(() => { irDecoding = false; retuneAll(); });
  }
  // The response as the settings want it: channels picked, length cut and faded.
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
  settings.crossfeed = readChoice('yta-xfeed', FEED_CHOICES);
  if (settings.crossfeed === 'auto') settings.crossfeed = 'off';
  const readFeed = () => {
    const value = readChoice('yta-xfeed', FEED_CHOICES);
    return value === 'auto' ? 'off' : value;
  };

  // B-Mode: a gentle bass shelf in the manner of the analogue bass
  // correction on high-end headphone amplifiers. The setting names the
  // frequency at which the lift reaches 12 dB; it keeps rising a little below
  // that and fades out above. The lower the frequency, the milder.
  // The popup also offers a custom shelf: its own frequency and its own
  // amount, from a 12 dB cut to a 12 dB lift (presets are always +12).
  // The shelf levels off this much past the named amount, further down.
  const BEEF_OVER_DB = 2;
  // Any whole Hz from 5 to 500; the popup offers 10, 20 and 40 or a custom one.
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

  // Clip guard: a limiter on the way out, so that whatever padded bits and
  // B-Mode add, peaks are held under full scale instead of being cut off flat.
  // It is only in the path while one of those two could push past full scale.
  const GUARD_RATIO = 20;        // the steepest the browser's compressor goes
  const GUARD_CEILING_DB = -0.3; // where the loudest possible peak should land
  // Two ways of guarding against clipping, or neither:
  //   limiter  let the gain through and hold individual peaks down as they come
  //   cap      never add more gain than there is room for, so nothing needs holding down
  const readGuard = () => {
    const value = readChoice('yta-guardmode', ['off', 'cap']);
    return value === 'auto' ? 'limiter' : value;
  };
  settings.guard = readGuard();

  // Purist supersedes all three: no gain, no crossfeed, no bass lift.
  const effPad = () => (settings.unity ? 0 : settings.pad);
  const effFeed = () => (settings.unity ? 'off' : settings.crossfeed);
  // 0 dB is a flat shelf: the same as off.
  const effBeef = () => (settings.unity || !settings.beefDb ? 'off' : settings.beef);
  const effConv = () => !settings.unity && settings.conv.on && !!irBytes;
  const effTube = () => (settings.unity || settings.tube.curve === 'auto' ? 'off' : settings.tube.curve);
  const wantsEngine = () => effPad() !== 0 || effFeed() !== 'off' || effBeef() !== 'off' || effConv() || effTube() !== 'off';
  // How far past full scale the current settings could push a full-level
  // signal, in dB. A B-Mode lift peaks BEEF_OVER_DB past what it gives back; a cut can't overshoot.
  const beefLifts = () => effBeef() !== 'off' && settings.beefDb > 0;
  const TUBE_OVER_DB = 0.5; // a full swing comes out up to 6% (0.5 dB) above full scale (bae_tubes.py prints each peak)
  const overshootDb = () => Math.max(0, effPad()) + (beefLifts() ? BEEF_OVER_DB : 0) + (effConv() ? Math.max(0, settings.conv.trim) : 0) +
    (effTube() !== 'off' ? TUBE_OVER_DB : 0);
  const effGuard = () => settings.guard === 'limiter' && overshootDb() > 0;

  // The cap works from how much room there is. A video's sound reaches the
  // engine already turned down by its volume (the slider, and YouTube's
  // normalization where that isn't bypassed), and sound can't arrive above
  // full level. So the room under full level is exactly that turn-down, and
  // gain up to that much cannot clip. Nothing is measured and nothing is
  // processed: it is arithmetic on a number already known.
  function headroomDb(media) {
    let level = 1;
    // (Mute is ignored on purpose: unmuting would otherwise bring the sound back
    // a moment before the gain had come down again.)
    try { level = patchable ? rawGet(media) : media.volume; } catch (_) { level = 1; }
    if (!(level > 0)) return Infinity; // turned right down: any gain is safe
    return Math.max(0, -20 * Math.log10(Math.min(1, level)));
  }
  // The padded-bits gain actually applied to this element, in dB.
  function appliedPad(media) {
    const asked = effPad();
    if (settings.guard !== 'cap' || !media) return asked;
    return Math.min(asked, headroomDb(media));
  }
  // B-Mode gives up some level to make room for its lift. With the limiter
  // (or no guard) it gives up the named amount and may overshoot by
  // BEEF_OVER_DB; under the cap it gives up that too, so the lift never passes
  // full level either. A cut needs no room.
  const beefRoomDb = () => (!beefLifts() ? 0 : settings.beefDb + (settings.guard === 'cap' ? BEEF_OVER_DB : 0));
  // The video's level changed: under the cap, the room changed with it.
  function recap(el) {
    if (settings.guard !== 'cap' || !padded.has(el)) return;
    try { tune(padded.get(el)); } catch (_) { /* keeps its last setting */ }
  }

  // The last thing that went wrong while starting or wiring the engine, kept
  // so the popup can say what it was instead of failing silently.
  let engineError = '';
  function noteError(where, error) {
    const text = error && (error.name || error.message) ? (error.name || 'Error') + ': ' + (error.message || '') : String(error);
    engineError = (where + ' - ' + text).slice(0, 200);
  }

  // Safari reports 'interrupted' as well as 'suspended'; either way it needs
  // waking, so anything that isn't running (or closed for good) gets a resume.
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
    if (typeof engine.createIIRFilter === 'function') {
      const a = Math.exp(-2 * Math.PI * hz / engine.sampleRate);
      return engine.createIIRFilter([1 - a], [1, -a]);
    }
    const filter = engine.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = Math.min(hz, engine.sampleRate / 2);
    filter.Q.value = 0.5;
    return filter;
  }

  // A first-order shelf: one zero and one pole, placed so the lift is exactly
  // `db` at `hz` and levels off BEEF_OVER_DB further below it. A cut (db < 0)
  // is the same shelf turned upside down: zero and pole swap places.
  // (popup.js draws this same curve; keep the two in step.)
  function beefShelf(hz, db) {
    const amount = Math.abs(db);
    const top = Math.pow(10, (amount + BEEF_OVER_DB) / 20);
    const at = Math.pow(10, amount / 10);
    const pole = hz * Math.sqrt((at - 1) / (top * top - at));
    const zero = pole * top;
    if (typeof engine.createIIRFilter === 'function') {
      const kp = Math.tan(Math.PI * pole / engine.sampleRate);
      const kz = Math.tan(Math.PI * zero / engine.sampleRate);
      const lift = [1 + kz, kz - 1], flat = [1 + kp, kp - 1];
      return db > 0 ? engine.createIIRFilter(lift, flat) : engine.createIIRFilter(flat, lift);
    }
    const filter = engine.createBiquadFilter(); // nearest stock shape
    filter.type = 'lowshelf';
    filter.frequency.value = Math.sqrt(pole * zero);
    filter.gain.value = Math.sign(db) * (amount + BEEF_OVER_DB);
    return filter;
  }

  // Every change of level or route is a short fade, never a jump: a jump in
  // the waveform is a click. There are two ways to fade:
  //
  //   scheduled - ask the audio engine to ramp (pin the current value, then
  //               ramp from it). Sample-accurate. Chrome and Firefox do this.
  //   stepped   - walk the value there in small steps from here. Safari's
  //               engine has been seen to ignore scheduled ramps on these
  //               nodes, and this is what it gets instead.
  //
  // Which one to use is found out, not assumed: every scheduled fade is
  // checked shortly afterwards. If the value didn't arrive it is set outright
  // and this browser is switched to stepped fades from then on (remembered
  // for next time), so a setting is never silently ignored.
  const FADE_S = 0.03;
  const STEPS = 10;        // stepped fade: this many steps...
  const STEP_GAP_MS = 4;   // ...this far apart, about 40 ms in all
  const aimed = new WeakMap(); // param -> the value it was last asked to reach
  let glideMisses = 0;         // how often a scheduled fade had to be corrected
  let stepped = false;
  try { stepped = localStorage.getItem('yta-stepfade') === '1'; } catch (_) { /* decide again this time */ }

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
        try { localStorage.setItem('yta-stepfade', '1'); } catch (_) { /* found again next time */ }
      }
    }, 150);
  }

  function cut(node) {
    try { if (node && typeof node.disconnect === 'function') node.disconnect(); } catch (_) { /* already apart */ }
  }

  // The route is five stages, each with its own way in and way out, joined in
  // whatever order the user picked (settings.order; see wire below):
  //
  //   beef   pre -+-> flat ----------+-> beefOut
  //               +-> shelf -> out --+
  //   feed   feedIn -> split L/R -> (direct + crossfed) -> merge -> feedOut
  //   tube   tubeIn -+-> tubeThru ----------------------------+-> tubeOut
  //                  +-> tubeDrive -> shaper -> tubeMakeup ----+
  //   conv   convIn -+-> dry ----------------------------------+-> convOut
  //                  +-> delay -> convolver -> wet -> convTrim -+
  //   pad    gain
  //   guard  guardIn -+-> thru -----------+-> guardOut
  //                   +-> limiter -> trim -+
  //
  // B-Mode fades from `flat` to the shelf; clip guard fades from `thru` to the
  // limiter; convolution fades from dry to wet; tube from thru to the shaper.
  function buildChain(media) {
    const source = openSource(media);
    const split = engine.createChannelSplitter(2);
    const merge = engine.createChannelMerger(2);
    const gain = engine.createGain();
    const chain = { gain, direct: [], cross: [], filters: [], delays: [], feedHz: FEED_CUTOFF_HZ, split, pre: null, flat: null, shelf: null, shelfOut: null,
      beef: 'off', thru: null, limiter: null, trim: null, guarded: false, media, source, head: null, order: '',
      convolver: null, convKey: '', shaper: null, tubeKey: '' };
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
    chain.tubeMakeup.connect(chain.tubeOut);
    // guard
    chain.guardIn = node();
    chain.thru = node();
    chain.guardOut = node();
    chain.guardIn.connect(chain.thru);
    chain.thru.connect(chain.guardOut);
    chain.stages = {
      beef: [chain.pre, chain.beefOut], feed: [chain.feedIn, chain.feedOut], tube: [chain.tubeIn, chain.tubeOut], conv: [chain.convIn, chain.convOut],
      pad: [gain, gain], guard: [chain.guardIn, chain.guardOut]
    };
    wire(chain);
    // An ear on the incoming sound, used only to find out whether any arrives
    // (see listen below). It leads to the output through a closed gain so the
    // engine keeps it running without it being heard.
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

  // Join the stages in the order picked: source, each stage, output. Only the
  // links between stages change; a stage's insides stay as they are.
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
    if (chain.feedHz !== hz) { // a filter's cutoff is fixed when it is made, so new ones replace the old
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

    // Convolution: a convolver is made for the response as the settings shape
    // it, and remade when those change. Off, it is taken out to save the work.
    const conv = settings.conv;
    if (effConv() && !irDecoded) needIr();
    const convOn = effConv() && !!irDecoded;
    const key = convOn ? [irStamp, conv.channels, conv.length, conv.norm].join('/') : '';
    if (chain.convKey !== key) {
      if (chain.convolver) cut(chain.convolver);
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

    // Tube: the shaper is made when switched on and its curve redrawn when the
    // curve or mix changes. Off, it is taken out to save the work.
    const tube = curveOf(effTube()) ? effTube() : 'off';
    const tubeKey = tube === 'off' ? '' : tube + '/' + settings.tube.mix + '/' + tubeStamp;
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
            chain.shaper = engine.createWaveShaper();
            chain.shaper.oversample = '4x'; // keeps the harmonics of high notes from folding back down
            chain.tubeDrive.connect(chain.shaper);
            chain.shaper.connect(chain.tubeMakeup);
          }
          const points = curveOf(tube);
          const mix = settings.tube.mix;
          const curve = new Float32Array(points.length);
          for (let i = 0; i < points.length; i++) curve[i] = mix * points[i] + (1 - mix) * tubeSpan * (2 * i / (points.length - 1) - 1);
          chain.shaper.curve = curve;
        } catch (error) { noteError('tube', error); }
      }
      chain.tubeKey = tubeKey;
    }
    const tubeOn = !!chain.shaper;
    const driveGain = Math.pow(10, settings.tube.drive / 20);
    glide(chain.tubeThru.gain, tubeOn ? 0 : 1);
    glide(chain.tubeDrive.gain, driveGain / tubeSpan);
    glide(chain.tubeMakeup.gain, tubeOn ? 1 / driveGain : 0);

    const beef = effBeef();
    const shape = beef === 'off' ? 'off' : beef + '/' + settings.beefDb; // a new amount needs a new shelf too
    if (chain.beef !== shape) {
      // Fade the old shelf out and take it apart once it is silent.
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

    // The browser's compressor, set up as a limiter: nothing happens below the
    // threshold, and above it the level rises only 1 dB for every GUARD_RATIO.
    // The threshold is placed so that even the worst case the current settings
    // allow lands at GUARD_CEILING_DB. The compressor also adds a fixed "makeup"
    // gain of its own; `trim` takes exactly that back out, so quiet passages
    // pass through at the level they came in.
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
      chain.trim.connect(chain.guardOut);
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

  // Some browsers keep playing a video themselves and hand the audio engine
  // only silence (Safari does this for streamed video, which is what YouTube
  // and Spotify are). Nothing here can then have any effect, and the honest
  // thing is to say so. So each chain is listened to: once any sound at all
  // has come through it is known to work; if a video has been playing aloud
  // for a few seconds and not one sample has arrived, it is known not to.
  const DEAF_AFTER_MS = 3000;
  let earBuffer = null;

  function listen(media) {
    const chain = padded.get(media);
    if (!chain || !chain.ear || chain.heard) return;
    const aloud = !media.paused && !media.muted && !(media.readyState < 3) &&
      (patchable ? rawGet(media) : media.volume) > 0 && engine.state === 'running';
    const now = Date.now();
    if (!aloud) { chain.checked = 0; return; }
    // On the paths where BAE plays the sound itself, silence only counts
    // while BAE is the one that should be playing it, not while it is still
    // getting ready or has handed the sound back to the video.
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

  // true when this element's sound is known not to reach the engine.
  function deaf(media) {
    const chain = padded.get(media);
    return !!chain && !!chain.ear && !chain.heard && (chain.silentMs || 0) >= DEAF_AFTER_MS;
  }

  // How much the clip guard is holding back right now, in dB (0 or more).
  function guardDb(media) {
    const chain = padded.get(media);
    if (!chain || !chain.guarded) return 0;
    if (media.paused) return 0; // the limiter keeps its last reading while nothing plays; that isn't "right now"
    const reduction = Number(chain.limiter.reduction);
    return Number.isFinite(reduction) && reduction < 0 ? -reduction : 0;
  }

  // The browser holds a new audio engine silent until the user has touched
  // the page. Rerouting before then would mute the video, so elements wait
  // here and play normally until the engine is actually running.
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
    if (padded.has(media)) {
      try { tune(padded.get(media)); } catch (error) { noteError('settings', error); }
      wakeEngine();
      return;
    }
    if (!wantsEngine() || !AudioEngine) return; // leave the audio path alone until asked
    try {
      if (!engine) {
        engine = new AudioEngine();
        if (typeof engine.addEventListener === 'function') engine.addEventListener('statechange', attachWaiting);
        route(media);
      }
      waiting.add(media);
      wakeEngine();
      attachWaiting();
    } catch (error) { noteError('start', error); }
  }

  // Browsers differ on which events count as the user touching the page, so
  // every likely one is tried; each is a no-op once the engine is running.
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

  // Everything above needs the video's sound inside the audio engine. There
  // is more than one way to get it there, and browsers differ in which work:
  //
  //   tap      ask the browser to route the element into the engine. The
  //            standard way. Safari hands over only silence for streamed
  //            video, which is what YouTube and Spotify are.
  //   capture  ask the browser for a live stream of the element's sound.
  //   rebuild  don't ask the browser for the sound at all: read the audio
  //            stream as the player downloads it, decode it here, and play
  //            it through the engine in step with the picture.
  //
  // The choice is read once, when the page loads (near the top of this file),
  // because the first and last need setting up before the player starts.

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
  // Put the element's level (and mute) onto the node that now carries it.
  function carryLevel(el) {
    const node = levelNode.get(el);
    if (!node || !silenced.has(el)) return;
    const level = el.muted ? 0 : silenced.get(el);
    if (engine) glide(node.gain, level); else node.gain.value = level;
  }
  // From here on `node` plays this element's sound: silence the element and
  // let the node carry its level and mute instead.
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

  // How far ahead of the playhead the browser has the video downloaded, in
  // seconds. The same on every audio path.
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

  // On the rebuild path: how much sound BAE has decoded ahead of the playhead.
  // null on the other paths, which have no such stage.
  function decodedAhead(media) {
    const rb = rebuilds.get(media);
    if (!rb || rb.failed) return null;
    const now = media.currentTime;
    let end = now;
    for (const chunk of rb.ready) if (chunk.t <= end + 0.05 && chunk.t + chunk.dur > end) end = chunk.t + chunk.dur;
    return Math.max(0, end - now);
  }

  // On the capture and rebuild paths BAE plays the sound itself. When there
  // is nothing to process (Purist is on, or every effect is off) that would
  // be processing for its own sake, so the sound is handed back to the video
  // element and plays the way the browser plays it, untouched.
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

  // The player hands its downloaded audio to the browser in pieces through
  // SourceBuffer.appendBuffer. Those pieces are fragmented MP4: a header
  // (moov) describing the audio, then pairs of boxes, a moof listing the
  // compressed frames in the mdat that follows it. This reads that format,
  // as far as AAC audio needs, and nothing more.
  const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const u64 = (b, o) => u32(b, o) * 4294967296 + u32(b, o + 4);
  const boxName = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

  // Call visit(name, start, end) for each box between from and to; start and
  // end bound the box's contents. Stops early if visit returns false.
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
      if (visit(boxName(b, o + 4), o + head, o + size) === false) return;
      o += size;
    }
  }

  // One length-prefixed descriptor inside an esds box.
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

  // The decoder's setup bytes (AudioSpecificConfig), from an esds box.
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

  // The list of frames a moof describes: where each run of them starts in the
  // data, and each frame's length in time and in bytes.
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

  // Everything known about one audio stream: how to decode it and every
  // compressed frame seen so far, in time order. A minute of AAC is about a
  // megabyte, so keeping a whole video's worth is cheap.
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

    // `bytes` is the next piece of the stream, exactly as the player appended it.
    store.feed = (bytes, shift) => {
      store.bytes += bytes.length;
      const all = new Uint8Array(held.length + bytes.length);
      all.set(held, 0);
      all.set(bytes, held.length);
      let o = 0;
      while (all.length - o >= 8) {
        let size = u32(all, o);
        let head = 8;
        const name = boxName(all, o + 4);
        if (size === 1) {
          if (all.length - o < 16) break;
          size = u64(all, o + 8);
          head = 16;
        }
        // Not the start of a box (the player jumped elsewhere in the stream):
        // drop what is held and start afresh with the next piece.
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

  // The stream this element is playing.
  function storeFor(media) {
    try {
      if (media.srcObject && storesIn.has(media.srcObject)) return storesIn.get(media.srcObject);
      const source = sourceAt.get(media.currentSrc || media.src);
      if (source && storesIn.has(source)) return storesIn.get(source);
    } catch (_) { /* fall through */ }
    return newestStore;
  }

  /* rebuild: decoding and playing in step with the picture */

  const AHEAD_S = 6;        // keep this much decoded beyond the playhead
  const CHUNK_S = 1;        // decoded sound is queued in pieces about this long
  const FIRST_CHUNK_S = 0.3; // ...but the first after a jump is short, to start sooner
  const DRIFT_S = 0.08;     // further out of step than this and it is lined up again
  const STARVED_MS = 5000;  // playing this long with nothing to play: give the sound back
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

  function stopNodes(rb) {
    for (const chunk of rb.ready) {
      if (!chunk.node) continue;
      try { chunk.node.stop(); } catch (_) { /* already finished */ }
      try { chunk.node.disconnect(); } catch (_) { /* already apart */ }
      chunk.node = null;
    }
    rb.anchor = null;
  }

  // Forget everything decoded and start again from wherever the playhead is.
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

  // Give up: hand the sound back to the element so nobody is left in silence.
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

  // Playing a recording faster by reading it out faster raises its pitch.
  // To keep the pitch, the sound is cut into short overlapping windows that
  // are each played at normal speed but taken from the recording at the new
  // pace: closer together to slow down, further apart to speed up. Each
  // window is nudged a few milliseconds either way to wherever it lines up
  // best with the one before, so the joins don't warble. (This is the
  // technique known as WSOLA; it is what browsers do for their own players.)
  const WINDOW = 2048;        // samples per window, about 46 ms
  const HOP = WINDOW / 2;     // windows overlap by half
  const REACH = 512;          // how far a window may be nudged, about 12 ms
  const hann = new Float32Array(WINDOW);
  for (let n = 0; n < WINDOW; n++) hann[n] = 0.5 - 0.5 * Math.cos(2 * Math.PI * n / WINDOW);

  // `speed` is how much faster than normal; `start` is the media time of the
  // first sample that will be pushed in.
  function makeStretcher(speed, rate, channels, start) {
    let held = []; // input not yet used up, one array per channel
    for (let c = 0; c < channels; c++) held.push(new Float32Array(0));
    let base = 0;     // position in the whole input of held[.][0]
    let count = 0;    // windows written so far
    let last = 0;     // where in the input the last window was taken from
    let written = 0;  // output samples produced so far
    const tail = [];  // second half of the last window, waiting for the next to overlap it
    for (let c = 0; c < channels; c++) tail.push(new Float32Array(HOP));

    // How well the stretch of input at `a` matches the one at `b` (both HOP long).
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
      // Add decoded sound; returns whatever stretched sound is now complete, or null.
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
          // Let go of input that can no longer be needed.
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

  // Join the decoded pieces collected so far into one buffer ready to play.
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
    // `stretch` is how much the sound has been compressed in time already; its
    // length in the video's time is that much longer than its own.
    const stretch = parts[0].stretch || 1;
    rb.ready.push({ t: parts[0].t, dur: total / parts[0].rate * stretch, buffer, node: null, stretch });
  }

  function takeDecoded(rb, data) {
    const frames = data.numberOfFrames;
    const rate = data.sampleRate;
    const channels = data.numberOfChannels;
    // Within one run the pieces follow each other exactly, sample for sample;
    // only the first is placed by its timestamp.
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
      // Pitch correction: bring the sound to the playing speed here, so it can be played at normal pitch.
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

  // Index of the last frame starting at or before `time` (or 0).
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
    if (end <= now) return; // already in the past
    let offset = 0;
    // Sound already brought to speed plays at its natural rate; the rest is
    // simply read out faster or slower, pitch and all.
    const readout = rate / chunk.stretch;
    if (when < now) {
      offset = (now - when) * readout;
      when = now;
    }
    const node = engine.createBufferSource();
    node.buffer = chunk.buffer;
    node.playbackRate.value = readout;
    node.connect(rb.out);
    node.start(when, offset);
    chunk.node = node;
  }

  // Called a few times a second and on every player event: decode a little
  // further ahead, and keep what is playing lined up with the picture.
  function pump(rb) {
    if (rb.failed) return;
    if (rb.busy) { rb.again = true; return; } // asked for while already at work: go round once more after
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
      // Nothing to process (Purist, or every effect off): stand by. The video
      // element gets its own sound back and nothing is decoded.
      if (!wantsEngine()) {
        if (rb.anchor || rb.ready.length || rb.fed !== null) restart(rb);
        if (levelNode.get(media) === rb.out) unsilence(media);
        rb.resting = true;
        rb.starved = 0;
        return;
      }
      rb.resting = false;
      // With pitch correction on, sound is brought to the playing speed as it
      // is decoded. A change of speed (or of that switch) means starting over.
      const pace = media.playbackRate || 1;
      const stretch = settings.pitchCorrection && Math.abs(pace - 1) > 0.001 ? pace : 1;
      if (stretch !== rb.stretch) {
        restart(rb);
        rb.stretch = stretch;
      }
      // The playhead is somewhere other than the stretch being prepared (a
      // jump that arrived without a seeking event): start again from here.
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
        // Nothing more to decode for now: don't sit on a part-filled chunk.
        if (rb.parts.length && rb.decoder.decodeQueueSize === 0 && (i >= frames.length || frames[i].t >= now + AHEAD_S)) closeChunk(rb);
      }

      // Drop what the playhead has passed.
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
          // The picture is moving and there is nothing to play. Wait a little,
          // then give the element its sound back instead of leaving silence.
          if (!rb.starved) rb.starved = Date.now();
          else if (Date.now() - rb.starved > STARVED_MS) {
            abandon(rb, !store ? (otherAudio ? "can't read this audio format (" + otherAudio + ')' : 'never saw the audio stream: reload the tab')
              : !store.config || !store.config.setup ? 'never saw the start of the audio stream: reload the tab'
              : 'no sound decoded at the playhead');
          }
          return;
        }
        // There is sound ready for this very moment. Only now is the element
        // silenced, so there is never a stretch with neither playing.
        takeSound(media, rb.out);
        rb.anchor = { ctx: engine.currentTime, media: now, rate };
        rb.off = 0;
        rb.drift = 0;
      }
      rb.starved = 0;
      for (const chunk of rb.ready) if (!chunk.node) schedule(rb, chunk);
    } catch (error) {
      abandon(rb, (error && error.message) || String(error));
    }
  }

  // One line for the popup about how the chosen path is doing.
  function pathReport(media) {
    if (audioPath !== 'rebuild') return '';
    const rb = rebuilds.get(media);
    const store = rb ? rb.store : storeFor(media);
    const seen = store ? store.frames.length + ' frames read' : (otherAudio ? 'audio is ' + otherAudio : 'no audio stream seen yet');
    if (!rb) return seen + ', not started';
    if (rb.failed) return 'stopped: ' + rb.failed;
    if (rb.resting) return seen + ', standing by: nothing to process, so the video plays its own sound';
    const queued = rb.ready.reduce((sum, chunk) => sum + chunk.dur, 0);
    return seen + ', ' + queued.toFixed(1) + ' s ready, ' +
      (rb.anchor ? 'playing, ' + Math.round(rb.drift * 1000) + ' ms off, lined up ' + rb.lineUps + ' times' : 'not playing');
  }

  // The same facts as separate figures, so the popup can set them out in
  // fixed places instead of in a sentence that reflows as the numbers change.
  function pathFigures(media) {
    if (audioPath !== 'rebuild') return null;
    const rb = rebuilds.get(media);
    const store = rb ? rb.store : storeFor(media);
    const figures = { frames: store ? store.frames.length : 0, state: 'not started', why: '' };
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

  // A browser never reports scrolling over an extension's toolbar icon, so the
  // popup-free way to change speed lives on the page instead:
  //   Option (Alt) + scroll over the player   faster / slower
  //   Option (Alt) + Up / Down                faster / slower
  //   Option (Alt) + 0                        back to 1x
  const SPEED_STEP = 0.05;
  const SPEED_MIN = 0.25;
  const SPEED_MAX = 3;
  let speedFlashUntil = 0; // show the speed line briefly after a change, even at 1x

  function nudgeSpeed(steps, reset) {
    if (settings.unity) return; // the purist setting keeps speed out of it
    const moved = Math.min(SPEED_MAX, Math.max(SPEED_MIN, settings.speed + steps * SPEED_STEP));
    const next = reset ? 1 : Math.round(moved * 100) / 100;
    speedFlashUntil = Date.now() + 1500;
    setTimeout(refreshBadge, 1600);
    if (next !== settings.speed) {
      settings.speed = next;
      everyMedia().forEach(media => applySpeed(media, true));
      // Hand the new value to bridge.js, which saves it.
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
    // On YouTube only over the player, so the rest of the page scrolls as usual.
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

  // A scroll listener that is allowed to cancel scrolling makes the browser
  // wait for the page's code before every scroll, which costs smoothness. So
  // that kind of listener is only in place while Option (Alt) is held. The
  // rest of the time a passive one watches, which costs the browser nothing.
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
    if (typeof document.removeEventListener === 'function') {
      document.removeEventListener('wheel', blockingWheel, BLOCKING);
    }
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
  if (typeof window.addEventListener === 'function') window.addEventListener('blur', disarm);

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

  // Short name for a MIME type such as: audio/mp4; codecs="mp4a.40.2"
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

  // real: what the element plays at. youtube: what YouTube asked for.
  // user: the slider. All 0..1 (user may be null).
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
    // The true level leaving the browser, as in the popup: the element's volume,
    // then padded bits, B-Mode's headroom and clip guard while the engine carries it.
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
      // Purist: one line, the level alone (nothing else is running to mention).
      if (settings.unity && patchable) lines.push('Purist  ' + text);
      else lines.push('Attenuation  ' + text + (settings.trueVolume && patchable ? ', bypassed' : ''));
    }
    if (works && settings.showAttenuation && effPad() !== 0 && padded.has(media)) {
      const applied = appliedPad(media);
      const signed = db => (db > 0 ? '+' : '\u2212') + Math.abs(db) + ' dB';
      lines.push('Gain  ' + (applied < settings.pad - 0.05 ? applied.toFixed(1) + ' dB of ' + signed(settings.pad) : signed(settings.pad)));
    }
    if (works && settings.showAttenuation && effFeed() !== 'off' && padded.has(media)) {
      lines.push('Crossfeed  ' + effFeed());
    }
    if (works && settings.showAttenuation && effTube() !== 'off' && padded.has(media)) {
      const named = { tape: 'Tape', vinyl: 'Vinyl', custom: 'Custom' }[effTube()] || effTube().toUpperCase();
      lines.push('Harmonics  ' + named + (settings.tube.drive ? ', drive +' + settings.tube.drive + ' dB' : ''));
    }
    if (works && settings.showAttenuation && effBeef() !== 'off' && padded.has(media)) {
      lines.push('B-Mode  ' + (settings.beefDb > 0 ? '+' : '\u2212') + Math.abs(settings.beefDb) + ' dB at ' + effBeef() + ' Hz');
    }
    if (settings.showAttenuation && guardDb(media) >= 0.1) {
      lines.push('Clip guard  \u2212' + guardDb(media).toFixed(1) + ' dB');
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
      // On YouTube the readout sits on the video. Elsewhere there may be no
      // video to sit on, so it floats above the player bar.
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

  setInterval(refreshBadge, 1000);
  document.addEventListener('visibilitychange', refreshBadge);

  if (patchable && managing()) everyMedia().forEach(el => takeOver(el));
  everyMedia().forEach(media => {
    applySpeed(media, false);
    route(media);
  });
})();
