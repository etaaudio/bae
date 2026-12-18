// SPDX-License-Identifier: MPL-2.0
// BAE. Copyright (C) 2026 ETA Audio LLC.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

const api = globalThis.browser || globalThis.chrome;
const DEFAULTS = {
  codecs: {}, // per site: { 'youtube.com': { audioCodec, videoCodec } }
  trueVolume: false, showCodec: true, showAttenuation: true, showSpeed: true, showBuffer: false,
  speed: 1, speedLast: 1.25, pitchCorrection: true, unity: false, unityAt: 0, crossfeed: 'off', beef: 'off', beefDb: '12', beefHz: '20', guardMode: 'limiter', audioPath: 'tap',
  outputId: '', outputLabel: '',
  feedDb: '6', feedHz: '700', feedUs: '280', feedRes: '6', feedSrc: '0', order: 'beef,tube,sat,feed,conv,pad,guard',
  convOn: false, convMix: '100', convTrim: '0', convDelay: '0', convLength: '100', convChannels: 'file', convNorm: true,
  tube: 'off', tubeDrive: '0', tubeMix: '40', satOn: false, // tubeMix: the 300B's 1% (HARMONICS_1PCT); preset links keep their own defaults (preset.js)
  ...SAT_DEFAULTS, // Saturator: harmonics.js
  tubeName: '300b', feedName: 'medium', // tube/crossfeed picks kept while off
  irName: '', irInfo: '', // irData is stored apart: it can be megabytes
  toneLast: '' // Tone's effects as they were when its button turned Tone off (JSON), for turning it back on
};
const settings = { ...DEFAULTS };
const el = id => document.getElementById(id);
// Opened as Chrome's side panel (manifest side_panel): it stays open, so it follows the window's tab.
const inPanel = new URLSearchParams(location.search).has('panel');
if (inPanel) document.documentElement.classList.add('panel');
const switches = Array.from(document.querySelectorAll('.switch[data-key], .zero[data-key]'));
const percent = value => Math.round(value * 100) + '%';
const MINUS = '\u2212';
const signed = n => (n > 0 ? '+' : n < 0 ? MINUS : '') + Math.abs(n); // '+3', '−3', '0'

let tabId = null;
let reloadingUntil = 0;
let host = '';
const chosen = key => (settings.codecs[host] || {})[key] || 'auto'; // unset = Auto
let site = 'youtube';

const NO_ENGINE = 'This browser has no audio engine to do this with.';
const CLICK_TO_START = 'Click the video once to start it. Browsers hold new audio processing until you touch the page.';
// true if the effect can't run yet (note says why)
function waiting(id, status) {
  if (status.padCan === false) say(id, NO_ENGINE);
  else if (!status.padOn) say(id, CLICK_TO_START, 'bad');
  else return false;
  return true;
}

async function saveApply() {
  try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
  render(await ask({ type: 'yta-apply', settings }));
}

async function ask(message) {
  if (tabId === null) return null;
  try {
    return (await api.tabs.sendMessage(tabId, message)) || null;
  } catch (_) {
    return null; // no YouTube page in this tab, or no access
  }
}

function showZero() {
  const purist = !!settings.unity, on = !!settings.trueVolume;
  el('zeroTitle').textContent = purist ? 'At 0 dB · Purist' : on ? 'At 0 dB' : 'Set to 0 dB';
  el('zeroSub').textContent = purist ? 'Full level, nothing processed' : on ? "Making up the site's turn-down, every video" : "Off: the site's turn-down applies";
}
function showSwitches() {
  showKnobs();
  showZero();
  showOrder();
  for (const button of switches) {
    button.setAttribute('aria-checked', String(!!settings[button.dataset.key]));
    if (button.dataset.key === 'trueVolume') button.disabled = !!settings.unity; // Purist is already at 0 dB
    if (button.dataset.key === 'pitchCorrection') button.disabled = !!settings.unity;
  }
  // Purist locks Volume and hides Tone; their settings are kept.
  const purist = !!settings.unity;
  volumeAlert();
  const volume = document.querySelector('section[data-group="attenuation"]');
  volume.classList.toggle('superseded', purist);
  for (const control of volume.querySelectorAll('button, input, select')) control.disabled = purist;
  speedRange.disabled = !!settings.unity;
  el('speedZone').classList.toggle('off', !!settings.unity);
  for (const preset of presets) preset.disabled = !!settings.unity;
  showItems();
  foldForPurist();
  document.querySelector('section[data-group="tone"]').hidden = purist || layout.hidden.includes('tone');
  document.body.classList.toggle('is-purist', purist);
  document.body.classList.toggle('is-bypassed', purist || !!settings.trueVolume);
  drawWire();
}

function say(id, text, tone) {
  el(id).textContent = text;
  el(id).className = 'line' + (tone ? ' ' + tone : '');
  if (id === 'verdict') volumeAlert();
}

// Volume's mark shows only above 0 dB (can clip); the rest goes under the meter.
function volumeAlert() {
  const over = typeof lastTotal === 'number' && lastTotal > 0.05 && !settings.unity;
  const text = over ? 'Playing ' + Math.abs(lastTotal).toFixed(1) + ' dB above full level, where it can clip. Lower Gain, or switch on Set to 0 dB.' : '';
  const mark = el('volAlert');
  mark.hidden = !over;
  mark.title = text;
  mark.setAttribute('aria-label', text);
}

/* ------------------------------- codec ------------------------------- */

const CODEC_NAMES = [
  ['mp4a.40.29', 'HE-AAC v2'], ['mp4a.40.5', 'HE-AAC'], ['mp4a.40.2', 'AAC-LC'], ['mp4a', 'AAC'],
  ['opus', 'Opus'], ['vorbis', 'Vorbis'], ['ec-3', 'E-AC-3'], ['ac-3', 'AC-3'], ['flac', 'FLAC'], ['alac', 'ALAC'],
  ['av01', 'AV1'], ['vp09', 'VP9'], ['vp9', 'VP9'], ['vp8', 'VP8'],
  ['avc1', 'H.264'], ['avc3', 'H.264'], ['hev1', 'HEVC'], ['hvc1', 'HEVC']
];

// "audio/mp4; codecs=\"mp4a.40.2\"" -> { name: "AAC-LC", id: "mp4a.40.2" }
function codec(mime) {
  if (!mime) return null;
  const match = /codecs\s*=\s*"?([^";]+)/i.exec(mime);
  const id = (match ? match[1] : mime).split(',')[0].trim();
  const low = id.toLowerCase();
  const hit = CODEC_NAMES.find(([prefix]) => low.startsWith(prefix));
  return { name: hit ? hit[1] : id, id };
}

function showFact(id, info) {
  const cell = el(id);
  cell.textContent = '';
  if (!info) {
    cell.textContent = 'Not detected';
    return;
  }
  cell.append(info.name);
  if (info.id && info.id !== info.name) {
    const raw = document.createElement('small');
    raw.textContent = ' ' + info.id;
    cell.append(raw);
  }
}

// Every codec known, with a type to ask the browser: menus fill before the page reports.
const MENU = {
  audio: [['aac', 'AAC', 'audio/mp4; codecs="mp4a.40.2"'], ['mp3', 'MP3', 'audio/mpeg'], ['opus', 'Opus', 'audio/webm; codecs="opus"'],
    ['vorbis', 'Vorbis', 'audio/webm; codecs="vorbis"'], ['flac', 'FLAC', 'audio/mp4; codecs="flac"'], ['alac', 'ALAC', 'audio/mp4; codecs="alac"'],
    ['ac-3', 'Dolby Digital', 'audio/mp4; codecs="ac-3"'], ['ec-3', 'Dolby Digital Plus', 'audio/mp4; codecs="ec-3"'],
    ['ac-4', 'Dolby AC-4', 'audio/mp4; codecs="ac-4.02.01.01"'], ['pcm', 'PCM', 'audio/wav']],
  video: [['h264', 'H.264', 'video/mp4; codecs="avc1.640028"'], ['hevc', 'HEVC', 'video/mp4; codecs="hvc1.1.6.L120.90"'],
    ['dovi', 'Dolby Vision', 'video/mp4; codecs="dvh1.05.06"'], ['vp8', 'VP8', 'video/webm; codecs="vp8"'],
    ['vp9', 'VP9', 'video/webm; codecs="vp09.00.40.08"'], ['av1', 'AV1', 'video/mp4; codecs="av01.0.08M.08"']]
};
const probe = document.createElement('video');
function canPlay(type) {
  try { return (globalThis.MediaSource && MediaSource.isTypeSupported(type)) || probe.canPlayType(type) !== ''; } catch (_) { return false; }
}

// Site's codecs first, then others this browser plays as "(Force) name".
function fillPicker(select, kind, choices, chosen) {
  const offered = new Map((choices || []).filter(c => c.site).map(c => [c.id, c]));
  const items = MENU[kind].map(([id, name, type]) => ({ id, name, site: offered.has(id),
    ok: offered.has(id) ? offered.get(id).browser !== false : canPlay(type) })).filter(c => c.site || c.ok);
  for (const c of offered.values()) {
    if (!MENU[kind].some(m => m[0] === c.id)) items.push({ id: c.id, name: c.name, site: true, ok: c.browser !== false });
  }
  items.sort((a, b) => b.site - a.site);
  if (chosen !== 'auto' && !items.some(c => c.id === chosen)) items.push({ id: chosen, name: chosen.toUpperCase(), site: false, ok: true });
  const key = JSON.stringify([items, chosen]);
  if (select.dataset.key === key) return;
  select.dataset.key = key;
  select.textContent = '';
  select.append(new Option('Auto', 'auto'));
  for (const c of items) {
    const option = new Option(!c.ok ? c.name + " (browser can't play)" : c.site ? c.name : '(Force) ' + c.name, c.id);
    option.disabled = !c.ok;
    select.append(option);
  }
  select.value = chosen;
}

// Under the readout, as on bestaudioenhancer.com; players BAE can't see into keep their caveat.
const SOURCE_NOTE = 'Your current browser settings.';
const HIDDEN_NOTE = 'This player streams out of the extension\'s sight: the bit rate is measured, the codec is a best guess.';

// "FLAC · 24-bit · 96 kHz · 2116 kbps"
const audioLine = s => [s.audioName && s.audioName + (s.likely ? ' (likely)' : ''), s.audioBits ? s.audioBits + '-bit' : '',
  s.audioRate ? s.audioRate / 1000 + ' kHz' : '', s.audioKbps ? s.audioKbps + ' kbps' : ''].filter(Boolean).join(' · ');

function forcedNote(kind, chosen, status) {
  if (chosen === 'auto') return '';
  const list = (status.choices && status.choices[kind]) || [];
  const found = list.find(c => c.id === chosen);
  const name = found ? found.name : chosen.toUpperCase();
  const now = kind === 'audio' ? status.audioId : status.videoId;
  if (found && !found.browser) return "This browser can't play " + name + ', so ' + kind + ' stays on Auto.';
  if (now === chosen) return '';
  if (!found || !found.site) return 'This site hasn\'t offered ' + name + ' yet. If nothing plays, set ' + kind + ' back to Auto.';
  return now ? 'Reload the tab to switch ' + kind + ' to ' + name + '.' : '';
}

const pickers = { audioCodec: el('audioCodec'), videoCodec: el('videoCodec') };
let lastChoices = { audio: [], video: [] };

// Lyte on this page too: its per-codec picks apply.
let lytePicks = { audio: 'auto', video: 'auto' };
const applied = key => { const l = lytePicks[key === 'audioCodec' ? 'audio' : 'video']; return l !== 'auto' ? l : chosen(key); };
const codecLabel = (kind, id) => (MENU[kind].find(m => m[0] === id) || [id, id.toUpperCase()])[1];

function showPickers() {
  fillPicker(pickers.audioCodec, 'audio', lastChoices.audio, applied('audioCodec'));
  fillPicker(pickers.videoCodec, 'video', lastChoices.video, applied('videoCodec'));
  pickers.audioCodec.disabled = lytePicks.audio !== 'auto';
  pickers.videoCodec.disabled = lytePicks.video !== 'auto';
  const picks = ['audioCodec', 'videoCodec'].filter(k => applied(k) !== 'auto').map(k => codecLabel(k === 'audioCodec' ? 'audio' : 'video', applied(k)));
  el('peek-pick').textContent = picks.length ? picks.join(' · ') : 'Auto';
}

for (const [key, select] of Object.entries(pickers)) {
  select.addEventListener('change', async () => {
    settings.codecs = { ...settings.codecs, [host]: { ...settings.codecs[host], [key]: select.value } };
    if (chosen('audioCodec') === 'auto' && chosen('videoCodec') === 'auto') delete settings.codecs[host];
    try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
    const reply = await ask({ type: 'yta-apply', settings });
    if (reply) {
      // Players pick formats at page load, so reload.
      reloadingUntil = Date.now() + 5000;
      try { await api.tabs.reload(tabId); } catch (_) { /* keep going */ }
      render(null);
      return;
    }
    render(reply);
  });
}

function showCodec(status) {
  const audio = codec(status.audio) || (status.audioName ? { name: status.audioName, id: '' } : null);
  const video = codec(status.video);
  showFact('audio', audio && { ...audio, name: audioLine({ ...status, audioName: audio.name }) });
  showFact('video', video);
  el('peek-codec').textContent = audio ? [audio.name, status.audioRate ? status.audioRate / 1000 + ' kHz' : ''].filter(Boolean).join(' · ') : 'Not playing';
  if (status.choices) lastChoices = status.choices;
  showPickers();
  if (!audio && !video) {
    say('codec', 'Play something, or reload the tab, to detect the codec.');
    return;
  }
  const notes = [forcedNote('audio', applied('audioCodec'), status), forcedNote('video', applied('videoCodec'), status)].filter(Boolean);
  say('codec', notes.length ? notes.join(' ') : status.how === 'hidden' ? HIDDEN_NOTE : SOURCE_NOTE, notes.length ? 'bad' : '');
}

/* ----------------------------- attenuation ----------------------------- */

function level(name, value) {
  const row = document.querySelector('[data-level="' + name + '"]');
  const known = typeof value === 'number' && isFinite(value);
  row.querySelector('.fill').style.width = known ? percent(Math.min(1, Math.max(0, value))) : '0';
  row.querySelector('.value').textContent = known ? percent(value) : '';
}

function clearMeter() {
  el('meter').classList.remove('bad');
  for (const name of ['user', 'asked', 'real']) level(name);
}

function showDb(main, detail) {
  const box = el('db');
  box.textContent = main;
  box.classList.toggle('goal', main === '0 dB');
  if (detail) {
    const small = document.createElement('small');
    small.textContent = ' ' + detail;
    box.append(small);
  }
}

// Signed dB; within 0.05 dB of zero reads 0 dB.
const signedDb = db => (Math.abs(db) < 0.05 ? '0 dB' : (db > 0 ? '+' : MINUS) + Math.abs(db).toFixed(1) + ' dB');

// Level leaving the browser: volume, then gain, B-Mode headroom, peak guard.
// Crossfeed leaves centred sound alone, so panned sound gets its own row.
function showTrueLevel(status) {
  const s = status && status.stages;
  const playing = status && typeof status.real === 'number' && status.real > 0 && !status.muted;
  if (!playing) { lastTotal = null; showStats('stages', []); return; }
  const volume = 20 * Math.log10(status.real);
  const total = volume + (s ? s.pad + s.beef + s.guard : 0);
  lastTotal = total;
  volumeAlert();
  el('padWarn').hidden = !(padDb > 0 && total > 0.05); // only while gain takes it past full level
  showDb(signedDb(total), Math.abs(total) < 0.05 ? 'full level' : total < 0 ? 'goal 0 dB' : 'above full level');
  level('real', Math.pow(10, total / 20)); // green bar: same true level, as a share of full scale
  if (!s) { showStats('stages', []); return; }
  const rows = [['Volume', signedDb(volume)]];
  if (s.pad) rows.push(['Gain', signedDb(s.pad)]);
  if (s.beef) rows.push(['B-Mode headroom', signedDb(s.beef)]);
  if (s.guard <= -0.05) rows.push(['Peak guard, now', signedDb(s.guard)]);
  if (s.feed) rows.push(['Crossfeed, panned sound', signedDb(s.feed)]);
  showStats('stages', rows.length > 1 ? rows : []);
}

function showAttenuationSteps(status) {
  const unity = settings.unity && status.canPatch;
  const full = (settings.unity || settings.trueVolume) && status.canPatch; // both play at 100%
  const who = settings.unity ? 'Purist' : 'At 0 dB';
  if (site !== 'youtube') {
    clearMeter();
    level('real', status.real);
    if (full && typeof status.real === 'number') {
      const atFull = Math.abs(status.real - 1) < 0.01;
      showDb(status.muted || status.real === 0 ? '–' : atFull ? '0 dB' : '–', atFull ? 'full level' : '');
      say('verdict', status.muted || status.real === 0 ? 'Muted.'
        : atFull ? who + ": playing at full level; this player's volume slider is ignored."
        : 'Not at full level yet. Nudge the volume slider, or reload the tab.', atFull ? 'good' : '');
    } else {
      showDb('–');
      say('verdict', 'Turn on Bypass attenuation to play at full level, whatever this player\'s volume slider says.');
    }
    return;
  }
  if (typeof status.real !== 'number') {
    clearMeter();
    showDb('–');
    say('verdict', 'No video on this page yet.');
    return;
  }
  level('user', status.user);
  level('asked', status.asked);
  level('real', status.real);
  el('meter').classList.remove('bad');

  if (!status.canPatch) {
    showDb('–');
    say('verdict', "This browser doesn't let the extension control the volume.", 'bad');
    return;
  }
  if (typeof status.user !== 'number') {
    showDb('–');
    say('verdict', "Can't read your volume setting on this page.");
    return;
  }
  if (status.muted || status.user === 0 || status.asked === 0) {
    showDb('–', 'muted');
    say('verdict', 'Muted or at zero volume, so there is nothing to measure.');
    return;
  }

  let db = 20 * Math.log10(status.asked / status.user);
  if (Math.abs(db) < 0.05) db = 0;
  const amount = Math.abs(db).toFixed(1) + ' dB';
  const reduced = db < 0;
  const honored = Math.abs(status.real - (full ? 1 : status.user)) < 0.01;
  showDb(reduced ? MINUS + amount : '0 dB', reduced ? 'to ' + percent(status.asked / status.user) : 'none');

  if (unity) {
    if (!honored) el('meter').classList.add('bad');
    say('verdict', honored
      ? 'Purist: playing at full level; the volume slider is ignored.'
      : 'Not at full level yet. Nudge the volume slider, or reload the tab.', honored ? 'good' : 'bad');
  } else if (!status.trueVolume) {
    say('verdict', reduced
      ? 'This video is being turned down by ' + amount + '.'
      : "This video isn't being turned down.");
  } else if (honored) {
    say('verdict', 'At 0 dB: the volume slider ' + (reduced ? 'and the site\'s ' + amount + ' turn-down are' : 'is') + ' made up for.', 'good');
  } else {
    el('meter').classList.add('bad');
    say('verdict', 'Not at full level yet. Nudge the volume slider, or reload the tab.', 'bad');
  }
}

/* -------------------------------- speed -------------------------------- */

const speedRange = el('speed');
const presets = Array.from(document.querySelectorAll('[data-speed]'));
const times = value => String(Math.round(value * 100) / 100) + '\u00d7';

function showSpeed() {
  const speed = Number(settings.speed) || 1;
  speedRange.value = String(speed);
  el('speedNow').textContent = times(speed);
  for (const button of presets) {
    button.setAttribute('aria-pressed', String(Math.abs(Number(button.dataset.speed) - speed) < 0.001));
  }
}

async function setSpeed(value) {
  const speed = Math.round(Math.min(3, Math.max(0.25, value)) * 100) / 100;
  if (!isFinite(speed) || speed === settings.speed) return;
  settings.speed = speed;
  if (speed !== 1) settings.speedLast = speed; // what Speed's switch brings back
  showSpeed();
  showItems();
  await saveApply();
}

speedRange.addEventListener('input', () => setSpeed(parseFloat(speedRange.value)));
for (const button of presets) {
  button.addEventListener('click', () => setSpeed(Number(button.dataset.speed)));
}


api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.speed) return;
  const speed = Number(changes.speed.newValue);
  if (isFinite(speed) && speed !== settings.speed) {
    settings.speed = speed;
    showSpeed();
    showItems();
  }
});

function showSpeedStatus(status) {
  if (settings.unity) {
    say('speedNote', 'Purist is on: playing at 1×, pitch untouched.');
    return;
  }
  if (typeof status.rate !== 'number') {
    say('speedNote', '');
    return;
  }
  const off = Math.abs(status.rate - settings.speed) > 0.01;
  const notes = [];
  let tone = '';
  if (settings.speed !== 1 && off) {
    notes.push('The player is at ' + times(status.rate) + '. Reload the tab.');
    tone = 'bad';
  } else if (settings.speed === 1 && off) {
    notes.push("Using YouTube's own speed, " + times(status.rate) + '.');
  }
  if (status.pitch === null) {
    notes.push("This browser can't switch pitch correction.");
  } else if (Math.abs(status.rate - 1) > 0.01) {
    notes.push(status.pitch ? 'Pitch is corrected.' : 'Pitch follows the speed.');
  }
  say('speedNote', notes.join(' '), tone);
}

/* -------------------------------- output -------------------------------- */

const outputSelect = el('output');
const unlockButton = el('unlock');


// from bridge.js: { supported, devices: [{id, label}], named, selected, current, error? }
function showOutputs(info) {
  outputSelect.textContent = '';
  outputSelect.append(new Option('System default', ''));
  unlockButton.hidden = true;

  if (!info) {
    outputSelect.disabled = true;
    say('outputNote', '');
    return;
  }
  if (!info.supported) {
    outputSelect.disabled = true;
    say('outputNote', "This browser can't send a tab's sound to a chosen device. Pick the output in your system sound settings instead.");
    return;
  }

  info.devices.forEach((device, index) => {
    outputSelect.append(new Option(device.label || 'Output ' + (index + 1), device.id));
  });
  const selected = info.selected || '';
  if (selected && !info.devices.some(device => device.id === selected)) {
    outputSelect.append(new Option((settings.outputLabel || 'Saved device') + ' (not connected)', selected));
  }
  outputSelect.value = selected;
  outputSelect.disabled = false;

  if (info.error) {
    say('outputNote', info.error === 'NotAllowedError'
      ? 'Microphone permission was declined, so the device list stays hidden.'
      : "Couldn't read the device list (" + info.error + ').', 'bad');
    unlockButton.hidden = info.named;
  } else if (!info.named) {
    unlockButton.hidden = false;
    say('outputNote', 'Browsers only list output devices for sites allowed to use the microphone. This asks for it on this site once, then turns the microphone straight off.');
  } else if (selected && info.current !== selected) {
    say('outputNote', "Couldn't switch to that output. It will be tried again when a video plays.", 'bad');
  } else {
    say('outputNote', selected ? 'This tab plays through the chosen device.' : '');
  }
}

async function loadOutputs() {
  showOutputs(await ask({ type: 'yta-outputs' }));
}

outputSelect.addEventListener('change', async () => {
  const chosen = outputSelect.options[outputSelect.selectedIndex];
  settings.outputId = outputSelect.value;
  settings.outputLabel = settings.outputId ? chosen.textContent.replace(/ \(not connected\)$/, '') : '';
  showOutputs(await ask({ type: 'yta-output-set', id: settings.outputId, label: settings.outputLabel }));
});

unlockButton.addEventListener('click', async () => {
  say('outputNote', 'Answer the microphone prompt in the browser window.');
  showOutputs(await ask({ type: 'yta-output-unlock' }));
});

/* -------------------------- tone: gain (above 0 dB) -------------------------- */

const padRange = el('pad');
let padDb = 0;

function showPad() {
  padRange.value = String(padDb);
  el('padNow').textContent = signedDbText(padDb);
  if (!(padDb > 0)) el('padWarn').hidden = true;
}

async function setPad(value) {
  if (settings.unity) return; // Purist adds no gain
  const db = Math.round(Math.min(20, Math.max(-20, value)) * 10) / 10;
  if (!isFinite(db) || db === padDb) return;
  padDb = db;
  showPad();
  render(await ask({ type: 'yta-pad', db }));
}

padRange.addEventListener('input', () => setPad(parseFloat(padRange.value)));
// 0 dB: the gain that brings the reading to exactly full level.
let lastTotal = null; // current level, dB (showTrueLevel)

const FEED_NAMES = { light: 'light', medium: 'medium', strong: 'strong', custom: 'custom', mono: 'mono', resistor: 'resistor' };
const FEED_PRESETS = { light: '9.5', medium: '6', strong: '4.5' }; // dB below the direct sound, at 700 Hz and 280 µs (page.js)
const FEED_HEAD_US = 630; // max interaural delay of a real head
const OHMS = { '-1': '0.1 Ω', 0: '1 Ω', 1: '10 Ω', 2: '100 Ω', 3: '1 kΩ', 4: '10 kΩ', 5: '100 kΩ', 6: '1 MΩ' };
const feedButtons = Array.from(document.querySelectorAll('[data-feed]'));
function showFeed() {
  const name = settings.feedName;
  for (const button of feedButtons) button.setAttribute('aria-pressed', String(button.dataset.feed === name));
  el('feedKnobs').hidden = name === 'mono' || name === 'resistor';
  el('resKnobs').hidden = name !== 'resistor';
  el('feedKnobs').querySelector('.delay').classList.toggle('far', Number(settings.feedUs) > FEED_HEAD_US);
  drawFeedStage();
}
// Moving a preset's slider makes it Custom.
for (const button of feedButtons) {
  button.addEventListener('click', async () => {
    const name = button.dataset.feed;
    settings.feedName = name;
    if (FEED_PRESETS[name]) Object.assign(settings, { feedDb: FEED_PRESETS[name], feedHz: '700', feedUs: '280' });
    if (FEED_NAMES[settings.crossfeed]) settings.crossfeed = name;
    showKnobs();
    showItems();
    showFeed();
    await saveApply();
  });
}

// Stage widens with crossfeed: delay sets width via the 630 µs head
// (sin of the angle); amount, how far sound leaves the head.
const FEED_DOTS = [[-0.95, 0.15], [-0.6, 0.55], [-0.3, 0.95], [0, 0.3], [0.05, 0.75], [0.35, 1], [0.65, 0.45], [0.9, 0.1],
  [-0.15, 0.05], [0.5, 0.8], [-0.8, 0.85], [0.2, 0.5], [-0.45, 0.25], [0.8, 0.7], [-0.05, 0.55]];
function drawResistor() {
  const r = Number(settings.feedRes), o = Number(settings.feedSrc), db = -20 * Math.log10(1 + Math.pow(10, r - o));
  const on = !!FEED_NAMES[settings.crossfeed] && !settings.unity;
  const ink = 'var(--ink)', soft = 'var(--soft)', blue = on ? 'var(--calm)' : soft, groove = 'var(--groove)';
  let svg = `<text class="big${on ? '' : ' off'}" x="0" y="12">${db > -0.05 ? '0' : MINUS + Math.abs(db).toFixed(0)} dB</text><text x="0" y="25">each channel into the other</text>`;
  const y1 = 46, y2 = 78, xl = 150, xr = 290, rx = 230;
  svg += `<text x="${xl - 6}" y="${y1 + 3}" text-anchor="end">L</text><text x="${xl - 6}" y="${y2 + 3}" text-anchor="end">R</text>`;
  for (const y of [y1, y2]) svg += `<line x1="${xl}" y1="${y}" x2="${xr}" y2="${y}" style="stroke:${ink};stroke-opacity:.6" stroke-width="1.5"/>` +
    `<rect x="${xl}" y="${y - 5}" width="22" height="10" rx="2" style="fill:var(--paper);stroke:${soft}"/>`;
  svg += `<text x="${xl + 11}" y="${y1 - 8}" text-anchor="middle" style="font-size:8px">${OHMS[o]}</text>`;
  let zig = `M ${rx} ${y1} L ${rx} ${y1 + 6}`;
  for (let i = 0; i < 6; i++) zig += ` L ${rx + (i % 2 ? -5 : 5)} ${(y1 + 9 + i * 3.3).toFixed(1)}`;
  zig += ` L ${rx} ${y2 - 6} L ${rx} ${y2}`;
  svg += `<path d="${zig}" style="fill:none;stroke:${blue}" stroke-width="${Math.max(0.6, 3 - r * 0.4)}"/>` +
    `<text x="${rx + 10}" y="${(y1 + y2) / 2 + 3}" style="fill:${blue}">${OHMS[r]}</text>` +
    `<circle cx="${rx}" cy="${y1}" r="2.5" style="fill:${blue}"/><circle cx="${rx}" cy="${y2}" r="2.5" style="fill:${blue}"/>` +
    `<path d="M ${rx - 14} ${y1 + 4} Q ${rx - 22} ${(y1 + y2) / 2} ${rx - 14} ${y2 - 4} M ${rx - 18} ${y2 - 9} L ${rx - 14} ${y2 - 4} L ${rx - 10} ${y2 - 9}" ` +
    `style="fill:none;stroke:${blue};stroke-opacity:${Math.max(0.08, Math.pow(10, db / 40)).toFixed(2)}" stroke-width="1.5"/>`;
  // Level vs resistor for this source: 1 Ω to 1 MΩ, 0 to -140 dB.
  const gx0 = 26, gx1 = 296, gy0 = 104, gy1 = 176, X = v => gx0 + (v / 6) * (gx1 - gx0), Y = d => gy0 + Math.min(1, -d / 140) * (gy1 - gy0);
  for (const d of [0, -40, -80, -120]) svg += `<line x1="${gx0}" x2="${gx1}" y1="${Y(d)}" y2="${Y(d)}" style="stroke:${groove}"/>` +
    `<text x="${gx0 - 4}" y="${Y(d) + 3}" text-anchor="end" style="font-size:8px">${d ? MINUS + -d : 0}</text>`;
  for (const v of [0, 2, 4, 6]) svg += `<text x="${X(v)}" y="${gy1 + 11}" text-anchor="${v === 6 ? 'end' : 'middle'}" style="font-size:8px">${OHMS[v]}</text>`;
  svg += `<rect x="${gx0}" y="${Y(0)}" width="${gx1 - gx0}" height="${Y(-12) - Y(0)}" style="fill:${blue};fill-opacity:.12"/>` +
    `<text x="${gx1 - 2}" y="${Y(-6) + 3}" text-anchor="end" style="font-size:8px;fill:${blue}">crossfeed range</text>`;
  let curve = '';
  for (let i = 0; i <= 60; i++) curve += (i ? 'L' : 'M') + X(i / 10).toFixed(1) + ' ' + Y(-20 * Math.log10(1 + Math.pow(10, i / 10 - o))).toFixed(1);
  svg += `<path d="${curve}" style="fill:none;stroke:${blue}" stroke-width="2"/>` +
    `<line x1="${X(r)}" x2="${X(r)}" y1="${gy0}" y2="${gy1}" style="stroke:${blue};stroke-opacity:.6" stroke-dasharray="2 3"/>` +
    `<circle cx="${X(r)}" cy="${Y(db).toFixed(1)}" r="4.5" style="fill:${blue}"/>`;
  return svg;
}
function drawFeedStage() {
  const stageEl = el('feedStage');
  if (settings.feedName === 'resistor') {
    stageEl.setAttribute('viewBox', '0 0 300 190');
    stageEl.innerHTML = drawResistor();
    return;
  }
  stageEl.setAttribute('viewBox', '0 0 300 150');
  const name = settings.feedName, on = !!FEED_NAMES[settings.crossfeed] && !settings.unity;
  // Off: same shape in grey, so on/off only changes colour.
  const mono = name === 'mono', db = mono ? 0 : Number(settings.feedDb);
  const us = Number(settings.feedUs), hz = Number(settings.feedHz);
  const k = Math.min(1, Math.pow(10, -db / 20) / 0.6), e = Math.pow(k, 0.7), m = mono ? 1 : 0;
  const angle = Math.asin(Math.min(1, us / FEED_HEAD_US)) * 180 / Math.PI;
  const dull = Math.min(1, 700 / hz), far = !mono && us > FEED_HEAD_US;
  const cx = 150, FRONT = 124, DEEP = 88, SQ = 18;
  const sinA = Math.sin(Math.max(angle, 6) * Math.PI / 180);
  const half = mono ? 16 : 132 * sinA, depth = mono ? DEEP : DEEP * e * (0.6 + 0.4 * dull);
  const hw = t => Math.min(146, half * 1.12 * (1 + 0.25 * t)), back = FRONT - depth, bow = mono ? 0 : e * 40 * Math.pow(sinA, 1.3);
  const yAt = (base, pan, t) => base - bow * (1 + 0.4 * t) * (1 - pan * pan);
  const edge = (base, t, dir) => Array.from({ length: 25 }, (_, i) => {
    const p = dir > 0 ? -1 + i / 12 : 1 - i / 12;
    return (i || dir < 0 ? 'L' : 'M') + (cx + p * hw(t)).toFixed(1) + ' ' + yAt(base, p, t).toFixed(1);
  }).join('');
  const blue = on ? 'var(--calm)' : 'var(--soft)', line = far && on ? 'var(--tube-glow)' : blue;
  let svg = '';
  if (e > 0.02) svg += `<path d="${edge(FRONT + 7, 0, 1)}${edge(back, 1, -1)}Z" style="fill:${blue};fill-opacity:${0.1 * e};stroke:${blue};stroke-opacity:${0.35 * e}" stroke-dasharray="3 3"/>`;
  const sx = half * (1 - m) * (0.3 + 0.7 * e), sp = sx / Math.max(1, hw(0));
  for (const side of [-1, 1]) {
    const x = cx + side * sx, y = yAt(FRONT, sp, 0) + (1 - e) * 14;
    svg += `<rect x="${(x - SQ / 2).toFixed(1)}" y="${(y - SQ / 2).toFixed(1)}" width="${SQ}" height="${SQ}" rx="4" style="fill:none;stroke:${line};stroke-opacity:.85" stroke-width="1.5" stroke-dasharray="4 3"/>`;
    if (side > 0 && !mono) svg += `<text x="${(x + SQ / 2 + 4).toFixed(1)}" y="${(y + 3).toFixed(1)}">${Math.round(angle)}°</text>`;
  }
  FEED_DOTS.forEach(([pan, d], i) => {
    const p = pan * 0.92, xo = cx + p * hw(d), yo = yAt(FRONT - 2 - d * (depth - 8), p, d), xi = cx + pan * 20, yi = FRONT + 16 - d * 6;
    svg += `<circle cx="${(xi + (xo - xi) * e).toFixed(1)}" cy="${(yi + (yo - yi) * e).toFixed(1)}" r="${((3 + (i % 3)) * (0.6 + 0.4 * e)).toFixed(1)}" style="fill:${blue};fill-opacity:${0.45 + (i % 4) * 0.12}"/>`;
  });
  {
    const width = e < 0.05 ? 'Between your ears' : mono ? 'Centre' : '±' + Math.round(angle) + '°';
    const stage = !on ? 'off' : e < 0.05 ? 'inside your head' : mono ? 'one source, full depth' : e < 0.6 ? 'opening up' : 'wide and deep';
    const big = 'big' + (on ? '' : ' off');
    svg += `<text x="0" y="9">Width</text><text class="${big}${far && on ? ' far' : ''}" x="0" y="24">${width}</text>` +
      `<text x="300" y="9" text-anchor="end">Stage</text><text class="${big}" x="300" y="24" text-anchor="end">${stage}</text>`;
  }
  el('feedStage').innerHTML = svg;
}

function showFeedStatus(status) {
  showFeed();
  const on = !!FEED_NAMES[settings.crossfeed];
  if (!on) say('feedNote', '');
  else if (waiting('feedNote', status)) return;
  else say('feedNote', 'Crossfeed is on', 'good');
}

// B-Mode shelf: 10/20/40 Hz presets at +12 dB; drag for 5-500 Hz (red past 100),
// -12..+12 dB. beef = Hz or 'off', beefDb = amount, beefHz = Hz kept while off.
const beefBox = el('beefBox');
const beefGraph = el('beefGraph');
const beefButtons = Array.from(document.querySelectorAll('[data-beef]'));
const BEEF_PRESETS = [10, 20, 40];
const BEEF_HZ = [5, 500];
const BEEF_BASS_TOP = 100; // past this the shelf reaches the mids: red
const BEEF_DB = [-12, 12];
const beefHz = v => (Number.isInteger(Number(v)) && v >= 5 && v <= 500 ? Number(v) : 0); // 0 means off
const beefDb = () => { const db = Number(settings.beefDb); return Number.isInteger(db) && db >= -12 && db <= 12 ? db : 12; };
const signedDbText = db => signed(db) + ' dB';
// A harmonic as a share of the note it rides on: -40 dB is 1%.
const pctText = db => {
  const p = 100 * Math.pow(10, db / 20);
  return p >= 10 ? Math.round(p) + '%' : p >= 1 ? +p.toFixed(1) + '%' : p >= 0.0001 ? +p.toPrecision(2) + '%' : '<0.0001%';
};
const beefName = v => (beefHz(v) ? signedDbText(beefDb()) + ' at ' + beefHz(v) + ' Hz' : '');
// page.js's beefShelf lift at f Hz, dB: `db` at hz, levelling off 2 dB further. Keep in step with page.js.
function beefLiftDb(hz, f, db) {
  if (!db) return 0;
  const amount = Math.abs(db), top2 = Math.pow(10, (amount + 2) / 10), at = Math.pow(10, amount / 10);
  const pole2 = hz * hz * (at - 1) / (top2 - at);
  return Math.sign(db) * 10 * Math.log10((top2 * pole2 + f * f) / (pole2 + f * f));
}
// Graph: 5 Hz-1 kHz log, -15..+15 dB. Lenses ride the Hz row (ly) and dB column (lx).
const G = { x0: 46, x1: 296, yt: 8, yb: 160, fLo: 5, fHi: 1000, dbHi: 15, dbLo: -15, lx: 21, ly: 180 };
const gx = f => G.x0 + (G.x1 - G.x0) * Math.log(f / G.fLo) / Math.log(G.fHi / G.fLo);
const gy = db => G.yt + (G.yb - G.yt) * (G.dbHi - db) / (G.dbHi - G.dbLo);
const fAt = x => G.fLo * Math.pow(G.fHi / G.fLo, (x - G.x0) / (G.x1 - G.x0));
const dbAt = y => G.dbHi - (y - G.yt) * (G.dbHi - G.dbLo) / (G.yb - G.yt);
const clampTo = (v, [lo, hi]) => Math.min(hi, Math.max(lo, Math.round(v)));
let beefDrag = null;
let beefHover = 0;
let beefFocus = null;

function beefState() {
  const on = beefHz(settings.beef);
  const hz = on || beefHz(settings.beefHz) || 20;
  const db = beefDb();
  return { on: !!on, hz, db, custom: db !== 12 || !BEEF_PRESETS.includes(hz) };
}

function drawBeef() {
  const { on, hz, db, custom } = beefState();
  beefBox.classList.toggle('cut', on && db < 0);
  beefBox.classList.toggle('high', on && hz > BEEF_BASS_TOP);
  for (const button of beefButtons) {
    const v = button.dataset.beef;
    button.setAttribute('aria-pressed', String(on && !custom && hz === Number(v)));
    button.classList.toggle('hov', beefHover === Number(v));
  }
  const NS = 'http://www.w3.org/2000/svg';
  const add = (parent, tag, attrs, text) => {
    const node = document.createElementNS(NS, tag);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (text != null) node.textContent = text;
    return parent.appendChild(node);
  };
  const refocus = beefFocus && beefGraph.contains(document.activeElement);
  beefGraph.replaceChildren();
  const x = gx(hz), y = gy(db), accent = on ? 'var(--acc)' : 'var(--soft)';
  const fade = (dist, near, far) => (dist < near ? 0 : Math.min(1, dist / far));
  for (const f of [10, 20, 40, 100, 200, 500, 1000]) {
    add(beefGraph, 'line', { x1: gx(f), x2: gx(f), y1: G.yt, y2: G.yb, stroke: 'var(--groove)' });
    add(beefGraph, 'text', { x: gx(f), y: G.ly + 4, 'text-anchor': 'middle', opacity: fade(Math.abs(gx(f) - x), 30, 60) }, f >= 1000 ? '1k' : f);
  }
  for (const d of [-12, -6, 0, 6, 12]) {
    add(beefGraph, 'line', { x1: G.x0, x2: G.x1, y1: gy(d), y2: gy(d), stroke: d ? 'var(--groove)' : 'var(--soft)', 'stroke-opacity': d ? 1 : 0.5 });
    add(beefGraph, 'text', { x: G.lx, y: gy(d) + 4, 'text-anchor': 'middle', opacity: fade(Math.abs(gy(d) - y), 22, 46) }, signed(d));
  }
  // Past 100 Hz the shelf leaves the bass: red along the bottom.
  if (hz > BEEF_BASS_TOP) add(beefGraph, 'line', { x1: gx(BEEF_BASS_TOP), x2: gx(BEEF_HZ[1]), y1: G.yb, y2: G.yb, stroke: 'var(--alarm)', 'stroke-width': 2, 'stroke-opacity': 0.5 });
  const path = (h, d) => {
    let p = '';
    for (let i = 0; i <= 80; i++) {
      const f = G.fLo * Math.pow(G.fHi / G.fLo, i / 80);
      p += (i ? 'L' : 'M') + gx(f).toFixed(1) + ' ' + gy(beefLiftDb(h, f, d)).toFixed(1);
    }
    return p;
  };
  const curve = (h, d, lit, dashed, pick) => {
    const p = path(h, d);
    const hit = add(beefGraph, 'path', { class: 'hit', d: p });
    hit.addEventListener('click', pick);
    if (!dashed) {
      hit.addEventListener('mouseenter', () => { beefHover = h; drawBeef(); });
      hit.addEventListener('mouseleave', () => { beefHover = 0; drawBeef(); });
    }
    const colour = lit ? 'var(--acc)' : h === beefHover && !dashed ? 'var(--ink)' : 'var(--soft)';
    add(beefGraph, 'path', { d: p, fill: 'none', 'pointer-events': 'none', stroke: colour,
      'stroke-opacity': lit || h === beefHover ? 1 : 0.55, 'stroke-width': lit ? 2.5 : 1.5, 'stroke-dasharray': dashed ? '4 3' : '' });
  };
  // Lit curve on top.
  const lit = on && !custom ? hz : 0;
  for (const p of [...BEEF_PRESETS.filter(h => h !== lit), ...BEEF_PRESETS.filter(h => h === lit)]) {
    curve(p, 12, p === lit, false, () => setBeef(p, 12, true));
  }
  if (custom) curve(hz, db, on, true, () => setBeef(hz, db, true));

  const guide = { stroke: accent, 'stroke-dasharray': '2 3', 'stroke-opacity': 0.6, 'pointer-events': 'none' };
  add(beefGraph, 'line', { x1: x, x2: x, y1: y, y2: G.ly - 17, ...guide });
  add(beefGraph, 'line', { x1: G.lx + 18, x2: x, y1: y, y2: y, ...guide });

  const dot = add(beefGraph, 'circle', { cx: x, cy: y, r: beefDrag === 'dot' ? 7 : 5.5, fill: accent, stroke: 'var(--paper)', 'stroke-width': 2, style: 'cursor: move' });
  dot.addEventListener('pointerdown', e => startDrag(e, 'dot', q => setBeef(fAt(q.x), dbAt(q.y), false)));

  // Lens: drag, or focus and use arrows.
  const lens = (id, cx, cy, value, unit, cursor, name, range, now, move, step) => {
    const t = add(beefGraph, 'g', { class: 'thumb' + (beefDrag === id ? ' drag' : ''), tabindex: 0, role: 'slider', 'data-id': id,
      'aria-label': name, 'aria-valuemin': range[0], 'aria-valuemax': range[1], 'aria-valuenow': now, 'aria-valuetext': value + ' ' + unit, style: 'cursor: ' + cursor });
    add(t, 'circle', { cx, cy, r: 17, fill: 'var(--paper)', stroke: accent, 'stroke-width': 1.5 });
    add(t, 'circle', { cx, cy, r: 14, fill: 'none', stroke: 'var(--groove)' });
    add(t, 'text', { x: cx, y: cy + 3, 'text-anchor': 'middle', style: 'font-size: 14px; fill: ' + accent }, value);
    add(t, 'text', { x: cx, y: cy + 12, 'text-anchor': 'middle', style: 'font-size: 8px; font-weight: 400; fill: var(--soft)' }, unit);
    t.addEventListener('pointerdown', e => startDrag(e, id, move));
    t.addEventListener('focus', () => { beefFocus = id; });
    t.addEventListener('keydown', e => {
      const s = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
      if (!s) return;
      e.preventDefault();
      beefFocus = id;
      step(s * (e.shiftKey ? 5 : 1));
    });
  };
  lens('hz', x, G.ly, String(hz), 'Hz', 'ew-resize', 'B-Mode frequency', BEEF_HZ, hz,
    q => setBeef(fAt(q.x), db, false), s => setBeef(hz + s, db, true));
  const dbShown = Math.round(db);
  lens('db', G.lx, y, signed(dbShown), 'dB', 'ns-resize', 'B-Mode amount', BEEF_DB, db,
    q => setBeef(hz, dbAt(q.y), false), s => setBeef(hz, db + s, true));
  if (refocus) {
    const t = beefGraph.querySelector('[data-id="' + beefFocus + '"]');
    if (t) t.focus({ preventScroll: true });
  }
}

function startDrag(e, id, move) {
  e.preventDefault();
  beefDrag = id;
  beefFocus = id === 'dot' ? null : id;
  beefGraph.setPointerCapture(e.pointerId);
  const at = ev => new DOMPoint(ev.clientX, ev.clientY).matrixTransform(beefGraph.getScreenCTM().inverse());
  beefGraph.onpointermove = ev => move(at(ev));
  move(at(e));
}
// Dragging only redraws; saved and sent on release.
beefGraph.addEventListener('pointerup', () => {
  if (!beefDrag) return;
  beefDrag = null;
  beefGraph.onpointermove = null;
  saveApply();
});

function showBeef() {
  if (!beefDrag) drawBeef();
}

function setBeef(hz, db, save) {
  hz = clampTo(hz, BEEF_HZ);
  settings.beef = settings.beefHz = String(hz);
  settings.beefDb = String(clampTo(db, BEEF_DB));
  drawBeef();
  if (save) saveApply();
}
for (const button of beefButtons) {
  const v = button.dataset.beef;
  button.addEventListener('click', () => setBeef(Number(v), 12, true));
  button.addEventListener('mouseenter', () => { beefHover = Number(v); drawBeef(); });
  button.addEventListener('mouseleave', () => { beefHover = 0; drawBeef(); });
}

function showBeefStatus(status) {
  showBeef();
  const { on, db } = beefState();
  const what = beefName(settings.beef);
  if (!on) say('beefNote', 'Off');
  else if (waiting('beefNote', status)) return;
  else {
    if (!db) say('beefNote', 'Flat', 'on');
    else if (beefHz(settings.beef) > BEEF_BASS_TOP) say('beefNote', what + ' · past the bass', 'on');
    else if (db < 0) say('beefNote', what + ' · bass cut', 'on');
    else say('beefNote', what + ' · level ' + MINUS + (status.beefRoom || db) + ' dB', 'on');
  }
}

const guardSelect = el('guardMode');
const GUARD_NAMES = { limiter: 'Intelligent', cap: 'Gain limit', off: 'Off' };
function showGuard() {
  guardSelect.value = GUARD_NAMES[settings.guardMode] ? settings.guardMode : 'limiter';
}
guardSelect.addEventListener('change', async () => {
  settings.guardMode = guardSelect.value;
  await saveApply();
});

function showGuardStatus(status) {
  showGuard();
  const mode = GUARD_NAMES[settings.guardMode] ? settings.guardMode : 'limiter';
  const beef = !!beefHz(settings.beef);
  const canClip = padDb > 0 || beef;
  if (settings.unity) say('guardNote', '');
  else if (mode === 'off') say('guardNote', canClip ? 'Off: peaks past full scale will clip.' : '', 'bad');
  else if (mode === 'cap') {
    if (!canClip) say('guardNote', 'Standing by. Nothing here can clip at these settings.');
    else if (padDb > 0 && typeof status.padApplied === 'number' && status.padApplied < padDb - 0.05) {
      say('guardNote', 'Limiting the gain to +' + status.padApplied.toFixed(1) + ' dB of the +' + padDb + ' asked for. Nothing is processed.', 'good');
    } else say('guardNote', 'All of the gain fits under 0 dB. Nothing is limited or processed.', 'good');
  }
  else if (!status.guard) say('guardNote', 'Standing by. Nothing here can clip at these settings.');
  // Fixed line so the panel doesn't jump as peaks come and go.
  else say('guardNote', 'On. Holding peaks back: ' + MINUS + (status.guardDb >= 0.1 ? status.guardDb : 0).toFixed(1) + ' dB', 'good');
}

// Audio path: read by the page at load.
const pathSelect = el('audioPath');
const PATH_NAMES = { tap: 'Tap', capture: 'Stream capture', rebuild: 'Rebuild' };
function showPath() {
  pathSelect.value = settings.unity || !PATH_NAMES[settings.audioPath] ? 'tap' : settings.audioPath;
  pathSelect.disabled = !!settings.unity; // Purist plays through Tap only
}
pathSelect.addEventListener('change', async () => {
  settings.audioPath = pathSelect.value;
  await saveApply();
});

// Rows are reused so a changed figure rewrites only its cell.
function showStats(id, rows) {
  const list = el(id);
  const labels = rows.map(row => row[0]).join('|');
  if (list.dataset.labels !== labels) {
    list.dataset.labels = labels;
    list.textContent = '';
    for (const [label] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = label;
      list.appendChild(dt);
      list.appendChild(document.createElement('dd'));
    }
  }
  const cells = list.querySelectorAll('dd');
  rows.forEach((row, i) => { if (cells[i].textContent !== row[1]) cells[i].textContent = row[1]; });
}

function showPathStatus(status) {
  showPath();
  const chosen = PATH_NAMES[settings.audioPath] ? settings.audioPath : 'tap';
  const rows = [];
  let note = '';
  let tone = '';
  const active = status.path && PATH_NAMES[status.path] ? status.path : chosen;
  const figures = status.pathFigures;
  if (settings.unity && active !== 'tap') {
    rows.push(['Path', PATH_NAMES[active] + ', resting']);
    note = 'Purist is on: the video plays its own sound, untouched, as on Tap.';
  } else if (figures) {
    rows.push(['Path', PATH_NAMES[active] + ', ' + figures.state]);
    rows.push(['Frames held', String(figures.frames) + (typeof figures.held === 'number' ? ' (' + figures.held.toFixed(1) + ' s)' : '')]);
    if (typeof figures.buffered === 'number') {
      rows.push(['Player holds', figures.buffered.toFixed(1) + ' s in ' + figures.ranges + (figures.ranges === 1 ? ' range' : ' ranges')]);
    }
    if (typeof figures.decoded === 'number') rows.push(['Decoded ahead', figures.decoded.toFixed(1) + ' s']);
    if (typeof figures.off === 'number') {
      rows.push(['Sync', signed(figures.off) + ' ms']);
      rows.push(['Re-aligned', figures.lineUps + (figures.lineUps === 1 ? ' time' : ' times')]);
    }
    if (figures.state === 'stopped') {
      note = 'Stopped: ' + figures.why + '. The video is playing its own sound.';
      tone = 'bad';
      // Nothing here is applied, whatever the controls say.
      for (const [id, on] of [['padNote', padDb > 0], ['feedNote', FEED_NAMES[settings.crossfeed]], ['beefNote', beefHz(settings.beef)]]) {
        if (on) say(id, 'Not applied: Rebuild has stopped. See Audio path.', 'bad');
      }
    }
    else if (figures.state === 'standing by') note = 'Nothing to process, so the video plays its own sound.';
  } else {
    rows.push(['Path', PATH_NAMES[active]]);
  }
  // Buffer: how far past the playhead is downloaded.
  if (typeof status.buffer === 'number') rows.push(['Buffer ahead', status.buffer.toFixed(1) + ' s']);
  if (status.path && status.path !== chosen) {
    note = 'This tab is still on ' + PATH_NAMES[status.path] + '. Reload it to switch to ' + PATH_NAMES[chosen] + '.';
    tone = 'bad';
  }
  showStats('pathStats', rows);
  say('pathNote', note, tone);
}

function showEngineStatus(status) {
  const wanted = padDb > 0 || !!FEED_NAMES[settings.crossfeed] || !!beefHz(settings.beef) || !!TUBE_NAMES[settings.tube];
  if (status.padDeaf) {
    // None of the per-control notes can be true here.
    for (const id of ['padNote', 'feedNote', 'tubeNote', 'beefNote', 'guardNote']) say(id, '');
    say('engineNote', 'No effect in this browser. It plays the video itself and passes no audio to extensions ' +
      '(a known Safari limitation with streamed video), so gain, tube, crossfeed, B-Mode and peak guard cannot ' +
      'change the sound on this audio path. Try Audio path: Rebuild below, then reload the tab.', 'bad');
    return;
  }
  if (!wanted && !status.padOn && !status.padError) { say('engineNote', ''); return; }
  const parts = ['Audio engine: ' + (status.padCan === false ? 'not available' : (status.padState || 'not started'))];
  parts.push(status.padOn ? 'processing this video' : status.padWaiting ? 'waiting to attach' : 'not attached');
  if (status.padOn) parts.push(status.padHeard ? 'audio is reaching it' : 'no audio has reached it yet');
  if (status.padFade) parts.push(status.padFade + ' fades');
  if (status.padMisses) parts.push('corrected: ' + status.padMisses);
  if (status.padError) parts.push('last error: ' + status.padError);
  say('engineNote', parts.join(' \u00b7 '), status.padError ? 'bad' : '');
}

function showPadStatus(status) {
  padDb = typeof status.pad === 'number' ? status.pad : 0;
  showPad();
  padRange.disabled = status.padCan === false || !!settings.unity || !!settings.trueVolume; // at 0 dB, Gain has nothing to do
  if (settings.unity) {
    say('padNote', 'Purist is on: no gain is added.');
    return;
  }
  if (status.padCan === false) {
    say('padNote', NO_ENGINE);
  } else if (padDb > 0 && status.padState === 'suspended') {
    say('padNote', 'The browser is holding the audio. Click the video once to start it.', 'bad');
  } else if (padDb > 0 && !status.padOn) {
    say('padNote', CLICK_TO_START, 'bad');
  } else if (padDb > 0 && status.guard && status.guardDb >= 0.5) {
    // Gain and peak guard pull against each other: say so, or the slider seems dead.
    say('padNote', '+' + padDb + ' dB asked for; peak guard is taking ' + status.guardDb.toFixed(1) +
      ' dB back, as this video is already near full level. Turn peak guard off for all of it.', 'bad');
  } else if (padDb > 0 && status.guardMode === 'cap' && typeof status.padApplied === 'number' && status.padApplied < padDb - 0.05) {
    say('padNote', '+' + status.padApplied.toFixed(1) + ' of +' + padDb + ' dB applied: all the room under full level. ' +
      'Lower the video\'s volume for more, or change Peak guard.');
  } else if (padDb > 0 && status.guardMode === 'cap') {
    say('padNote', 'Playing +' + padDb + ' dB, all of it under full level.');
  } else {
    say('padNote', padDb === 0 && status.padOn ? 'Back at 0 dB. Reload the tab to return to the untouched audio path.' : '');
  }
}

/* ------------------------------ panel layout ------------------------------ */

// Open, hidden and help-text state persist between openings.
const LAYOUT_KEY = 'mg-layout-2';
const layout = { open: ['attenuation'], hidden: [], help: false };
try {
  const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null');
  if (saved && Array.isArray(saved.open) && Array.isArray(saved.hidden)) Object.assign(layout, saved);
} catch (_) { /* first run, or storage unavailable */ }
// Codec always opens folded; a click shows the choices.
layout.open = layout.open.filter(key => key !== 'codec');
layout.folded = layout.folded && typeof layout.folded === 'object' ? layout.folded : {}; // cards folded by hand
// Experimental became Tone (4.1).
for (const list of [layout.open, layout.hidden]) list.forEach((key, i) => { if (key === 'experimental') list[i] = 'tone'; });
const saveLayout = () => {
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch (_) { /* not remembered */ }
};
const groups = Array.from(document.querySelectorAll('section[data-group]'));

function applyLayout() {
  document.body.classList.toggle('with-help', !!layout.help);
  el('showHelp').checked = !!layout.help;
  for (const section of groups) {
    const key = section.dataset.group;
    const shown = !layout.hidden.includes(key);
    section.hidden = !shown || (key === 'tone' && !!settings.unity) // Purist hides Tone
      || (key === 'codec' && site !== 'youtube'); // the codec card is for YouTube only
    const box = document.querySelector('[data-show="' + key + '"]');
    if (box) box.checked = key === 'codec' ? shown : !section.hidden;
  }
  const count = layout.hidden.length;
  el('peek-customize').textContent = count ? count + ' hidden' : '';
}

for (const section of groups) {
  const key = section.dataset.group;
  const fold = section.querySelector('details');
  fold.open = layout.open.includes(key);
  fold.addEventListener('toggle', () => {
    if (settings.unity || key === 'codec') return; // folded for Purist, or Codec: not remembered
    layout.open = layout.open.filter(name => name !== key);
    if (fold.open) layout.open.push(key);
    saveLayout();
  });
}
for (const box of document.querySelectorAll('[data-show]')) {
  box.addEventListener('change', () => {
    const key = box.dataset.show;
    layout.hidden = layout.hidden.filter(name => name !== key);
    if (!box.checked) layout.hidden.push(key);
    saveLayout();
    applyLayout();
  });
}
el('showHelp').addEventListener('change', () => {
  layout.help = el('showHelp').checked;
  saveLayout();
  applyLayout();
});
applyLayout();

// Purist folds every section; off restores the user's layout.
// Opening one by hand under Purist isn't remembered.
let foldedForPurist = null;
function foldForPurist() {
  const purist = !!settings.unity;
  if (foldedForPurist === purist) return;
  foldedForPurist = purist;
  for (const section of groups) {
    section.querySelector('details').open = purist ? false : layout.open.includes(section.dataset.group);
  }
  if (purist) el('customize').open = false;
}

// Icon: background.js keeps it between openings; this paints at once
// and adds this tab's padded bits and unsaved gain.
let painted = '';
function paintIcon() {
  // Purist card, in the toolbar icon's colour: green Purist, amber a Tone effect ("Tone"), blue
  // otherwise. The switch still turns Purist on and off.
  const tone = (typeof settings.tube === 'string' && settings.tube !== 'off')
    || (typeof settings.crossfeed === 'string' && settings.crossfeed !== 'off')
    || (Number(settings.beef) >= 5 && Number(settings.beef) <= 500 && Number(settings.beefDb) !== 0)
    || !!settings.satOn || (!!settings.convOn && !!settings.irName);
  const card = settings.unity ? 'green' : tone ? 'amber' : 'blue';
  document.body.dataset.card = card;
  el('puristLabel').textContent = card === 'amber' ? 'Tone' : 'Purist';
  const key = (padDb > 0) + '/' + tabId + '/' + JSON.stringify(settings);
  if (key === painted || typeof tabId !== 'number') return;
  painted = key;
  try { Promise.resolve(api.runtime.sendMessage({ type: 'yta-icon', tabId, pad: padDb })).catch(() => {}); } catch (_) { /* keeps its colour */ }
}

function updatePeeks() {
  paintIcon();
  const text = id => (el(id).firstChild ? el(id).firstChild.textContent : el(id).textContent).trim();
  const speed = Number(settings.speed) || 1;
  const db = text('db');
  el('peek-attenuation').textContent = settings.unity ? '0 dB · purist'
    : (db === '…' || db === '–' ? '' : db + ' · ') + (settings.trueVolume ? 'at 0 dB' : 'off');
  const toneNames = t => [beefHz(t.beef) ? 'B-Mode' : '', TUBE_NAMES[t.tube] || '', t.satOn ? 'saturator' : '', FEED_NAMES[t.crossfeed] ? 'crossfeed' : '',
    t.convOn ? 'convolution' : ''].filter(Boolean);
  let saved = [];
  try { saved = settings.toneLast ? toneNames(JSON.parse(settings.toneLast)) : []; } catch (_) { /* nothing saved */ }
  const nowOn = toneNames(settings);
  // Off: what Tone's button brings back.
  el('peek-tone').textContent = settings.unity ? 'off · purist'
    : [nowOn.length ? nowOn.join(' · ') : saved.length ? 'off · ' + saved.join(' · ') : '',
      speed !== 1 ? times(speed) + (settings.pitchCorrection ? '' : ' pitch free') : ''].filter(Boolean).join(' · ');
  const device = outputSelect.options[outputSelect.selectedIndex];
  el('peek-output').textContent = [settings.audioPath !== 'tap' && PATH_NAMES[settings.audioPath], device && device.textContent].filter(Boolean).join(' · ');
}

/* ------------------------------- plumbing ------------------------------- */

function blank(message, tone) {
  clearMeter();
  el('audio').textContent = '–';
  el('video').textContent = '–';
  el('peek-codec').textContent = 'Not playing';
  showDb('–');
  say('codec', message, tone); // Codec is the open section, so the reason shows there too
  for (const id of ['speedNote', 'padNote', 'feedNote', 'beefNote', 'guardNote', 'engineNote', 'pathNote']) say(id, '');
  showStats('pathStats', []);
  say('verdict', message, tone);
  updatePeeks();
}

function render(reply) {
  if (!reply) {
    if (Date.now() < reloadingUntil) blank('Reloading the tab...');
    else blank("Reload this tab: BAE can't reach it. That happens after BAE is updated or turned on, or on a site it isn't allowed on yet.", 'bad');
    return;
  }
  if (reply.duplicate) {
    blank('Another copy of BAE is running on this page, so this one stays out of the way. Turn off all but one copy in your browser\'s extension settings, then reload this tab.', 'bad');
    return;
  }
  let status = null;
  try { status = JSON.parse(reply.status); } catch (_) { /* handled below */ }
  if (!reply.pageScript || !status) {
    blank("The extension's page script isn't running. It needs Safari 18.4, Chrome 111 or Firefox 128 or later. Update the browser, then reload this tab.", 'bad');
    return;
  }
  if (site !== (site = status.site || 'youtube')) { applyLayout(); drawWire(); }
  if (reply.host) host = reply.host;
  el('lyteNote').hidden = !status.lyte;
  lytePicks = status.lyte ? { audio: status.lyteAudio || 'auto', video: status.lyteVideo || 'auto' } : { audio: 'auto', video: 'auto' };
  showCodec(status);
  showAttenuationSteps(status);
  showTrueLevel(status);
  showSpeedStatus(status);
  showPadStatus(status);
  showFeedStatus(status);
  showBeefStatus(status);
  showGuardStatus(status);
  showTubeStatus(status);
  showSatStatus(status);
  showConvStatus(status);
  showItems();
  showEngineStatus(status);
  showPathStatus(status);
  updatePeeks();
}

async function check() {
  render(await ask({ type: 'yta-status' }));
}

async function toggle(key) {
  settings[key] = !settings[key];
  if (MOVERS[key]) {
    const card = MOVERS[key];
    if (settings[key]) delete layout.folded[card];
    else if (!el('menu-' + card).hidden) layout.folded[card] = false; // switched off: stays open
  }
  if (key === 'unity') settings.unityAt = Date.now(); // shared with Lyte: the newest switch wins
  if (key === 'trueVolume' && settings.trueVolume && padDb) setPad(0); // at 0 dB already: no gain on top
  showSwitches();
  await saveApply();
}

for (const button of switches) {
  button.addEventListener('click', () => toggle(button.dataset.key));
}

// Tone's button: off saves which effects were on; on brings those back (Harmonics with its last
// model if nothing was saved, or the saved ones no longer exist).
const toneIsOn = () => !!TUBE_NAMES[settings.tube] || !!FEED_NAMES[settings.crossfeed] || !!beefHz(settings.beef) || !!settings.satOn || !!settings.convOn;
async function toggleTone() {
  if (settings.unity) return; // Purist keeps Tone off
  if (toneIsOn()) {
    settings.toneLast = JSON.stringify({ tube: settings.tube, crossfeed: settings.crossfeed, beef: settings.beef, satOn: settings.satOn, convOn: settings.convOn });
    Object.assign(settings, { tube: 'off', crossfeed: 'off', beef: 'off', satOn: false, convOn: false });
  } else {
    let last = null;
    try { last = JSON.parse(settings.toneLast); } catch (_) { /* nothing saved */ }
    const back = last && typeof last === 'object' ? {
      tube: TUBE_NAMES[last.tube] ? last.tube : 'off',
      crossfeed: FEED_NAMES[last.crossfeed] ? last.crossfeed : 'off',
      beef: beefHz(last.beef) ? last.beef : 'off',
      satOn: !!last.satOn,
      convOn: !!last.convOn && !!settings.irName,
    } : {};
    Object.assign(settings, back);
    if (!toneIsOn()) settings.tube = TUBE_NAMES[settings.tubeName] ? settings.tubeName : DEFAULTS.tubeName;
  }
  showSwitches();
  showItems();
  showFeed();
  showBeef();
  await saveApply();
}
el('toneToggle').addEventListener('click', event => { event.preventDefault(); toggleTone(); });
// Folded Tone's effect cards: the button turns that effect off and leaves the others on, as its own
// switch would; turning off the last one turns Tone off, so Tone's button brings it back. Anywhere
// else opens Tone to change them.
el('toneList').addEventListener('click', event => {
  const dot = event.target.closest('.mini-dot');
  if (dot) {
    if (document.querySelectorAll('.tone-mini').length <= 1) { toggleTone(); return; } // the last one: saved for Tone's button
    const item = el(dot.closest('.tone-mini').dataset.item);
    const own = item && item.querySelector('.switch.lead');
    if (own) own.click();
    return;
  }
  if (!event.target.closest('.mini-open')) return;
  document.querySelector('.path > section[data-group="tone"] > details').open = true; // its toggle saves the layout
});

// data-set sliders/menus save as they move.
const knobs = Array.from(document.querySelectorAll('[data-set]'));
const knobText = input => input.hasAttribute('data-ohms') ? OHMS[input.value] : (input.hasAttribute('data-minus') ? MINUS : '') +
  String(input.value).replace('-', MINUS) + (input.dataset.unit || '');
// A slider's readout: text, or a box to type in (input.typed), which the slider itself rounds and clamps.
const showOut = (range, text = knobText(range)) => {
  const out = range.nextElementSibling;
  if (out.matches('input.typed')) { if (document.activeElement !== out) out.value = range.value; } else out.textContent = text;
};
for (const box of document.querySelectorAll('input.typed')) {
  box.addEventListener('change', () => {
    const range = box.previousElementSibling;
    if (box.value !== '' && Number.isFinite(Number(box.value))) range.value = box.value;
    box.value = range.value;
    range.dispatchEvent(new Event('input'));
  });
}
function showKnobs() {
  for (const input of knobs) {
    input.value = settings[input.dataset.set];
    if (input.type === 'range') showOut(input);
  }
}
let knobSave = null;
for (const input of knobs) {
  input.addEventListener(input.type === 'range' ? 'input' : 'change', () => {
    settings[input.dataset.set] = String(input.value);
    if (input.type === 'range') showOut(input);
    if (input.dataset.set === 'tubeDrive' || input.dataset.set === 'tubeMix') drawTubeGraph();
    if (/^feed(Db|Hz|Us)$/.test(input.dataset.set) && settings.feedName !== 'custom') { // a preset, moved: now Custom
      settings.feedName = 'custom';
      if (FEED_NAMES[settings.crossfeed]) settings.crossfeed = 'custom';
    }
    if (input.dataset.set.startsWith('feed')) showFeed();
    if (knobSave) return; // a dragged slider saves at most once a frame
    knobSave = requestAnimationFrame(async () => {
      knobSave = null;
      await saveApply();
    });
  });
}

// Convolution file is picked in ir.html: some browsers close a toolbar
// popup when a file picker opens.
el('irLoad').addEventListener('click', () => {
  const url = api.runtime.getURL('ir.html');
  Promise.resolve(api.windows && api.windows.create ? api.windows.create({ url, type: 'popup', width: 380, height: 260 }) : api.tabs.create({ url }))
    .catch(() => api.tabs.create({ url }));
});
function showConvStatus(status) {
  el('irLoad').textContent = settings.irName ? 'Replace ' + settings.irName : 'Load an impulse response (.wav)';
  say('irFacts', settings.irName ? settings.irInfo : '');
  el('convKnobs').hidden = !settings.irName;
  if (!settings.convOn) say('convNote', '');
  else if (!settings.irName) say('convNote', 'Load an impulse response to use convolution.', 'bad');
  else if (waiting('convNote', status)) return;
  else if (!status.convReady) say('convNote', status.padError && /impulse|convolution/.test(status.padError) ? "Couldn't use this file: " + status.padError : 'Getting the response ready...');
  else say('convNote', 'Convolution is on.', 'good');
}

// Harmonics: H2-H6 of a full-level tone at the set drive and mix, from the same curves page.js uses.
const TUBE_NAMES = { '300b': '300B', 845: '845', '6sn7': '6SN7', '12au7': '12AU7', tape: 'Tape', vinyl: 'Vinyl' };
const ORDINALS = ['2nd', '3rd', '4th', '5th', '6th'];
function harmonicsOf(points, drive, mix) { // [H2..H6] in dB below the tone
  const last = points.length - 1;
  const shape = x => { // as the WaveShaperNode does: linear between points, held past the ends
    const at = Math.min(last, Math.max(0, (x / TUBE_SPAN + 1) / 2 * last));
    const i = Math.min(last - 1, Math.floor(at));
    const y = points[i] + (points[i + 1] - points[i]) * (at - i);
    return mix * y + (1 - mix) * Math.min(TUBE_SPAN, Math.max(-TUBE_SPAN, x));
  };
  const N = 1024;
  const bins = [];
  for (let k = 1; k <= 6; k++) {
    let re = 0, im = 0;
    for (let n = 0; n < N; n++) {
      const y = shape(drive * Math.sin(2 * Math.PI * n / N));
      re += y * Math.cos(2 * Math.PI * k * n / N);
      im += y * Math.sin(2 * Math.PI * k * n / N);
    }
    bins[k - 1] = Math.hypot(re, im);
  }
  return bins.slice(1).map(b => 20 * Math.log10(Math.max(b, 1e-12) / bins[0]));
}
const tubeHarmonics = () => harmonicsOf(TUBE_CURVES[settings.tubeName], Math.pow(10, Number(settings.tubeDrive) / 20), Number(settings.tubeMix) / 100);
const totalText = all => 'Total ' + pctText(10 * Math.log10(all.reduce((sum, db) => sum + Math.pow(10, db / 10), 0))) +
  ', mostly the ' + ORDINALS[all.indexOf(Math.max(...all))] + '.';
// H2-H6 bars, even green (warm), odd amber (edgier).
function drawTubeGraph() {
  // From the settings alone, so it shows even when the tab can't be reached.
  const h = tubeHarmonics();
  el('tubeThd').textContent = totalText(h).replace('Total', 'Total harmonic');
  const TOP = 0, BOT = -110, X0 = 46, W = 250, Y0 = 8, H = 112; // X0: room for 0.001%
  const y = db => Y0 + (TOP - Math.max(BOT, Math.min(TOP, db))) / (TOP - BOT) * H;
  let svg = '';
  for (let db = -20; db >= -100; db -= 20) {
    svg += '<line class="grid" x1="' + X0 + '" x2="' + (X0 + W) + '" y1="' + y(db) + '" y2="' + y(db) + '"/>' +
      '<text x="' + (X0 - 6) + '" y="' + (y(db) + 4) + '" text-anchor="end">' + pctText(db) + '</text>';
  }
  const slot = W / h.length;
  h.forEach((db, i) => {
    const x = X0 + i * slot + slot * 0.2, w = slot * 0.6, top = y(db);
    svg += '<rect class="' + (i % 2 ? 'odd' : 'even') + '" x="' + x.toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + w.toFixed(1) +
      '" height="' + (y(BOT) - top).toFixed(1) + '" rx="3"/>' +
      '<text class="val" x="' + (x + w / 2).toFixed(1) + '" y="' + (top - 4).toFixed(1) + '" text-anchor="middle">' +
      (db <= BOT ? '' : pctText(db)) + '</text>' +
      '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (Y0 + H + 16) + '" text-anchor="middle">' + ORDINALS[i] + '</text>';
  });
  el('tubeGraph').innerHTML = svg;
}

// Saturator: three bands (harmonics.js), each band's 2nd-6th in its own colours,
// bass red to orange, mid yellow to green, treble blue to purple.
const SAT_COLOURS = [['#E24B4A', '#E5573C', '#E8662F', '#EB7826', '#EF8A22'],
  ['#E8C22E', '#CDC42E', '#B8C232', '#8DBB3E', '#639922'],
  ['#378ADD', '#4F80DC', '#6A78DA', '#7B6FD8', '#8A5FD6']];
const SAT_HINTS = { stereo: 'Left and right both go through the bands.', mid: 'Only the mid (vocals, kick, bass) goes through; the side stays clean.',
  side: 'Only the side (width, reverb) goes through; the mid stays clean.' };
const satBands = () => parseBands(settings.satBands);
const hzText = hz => (hz >= 1000 ? (hz / 1000).toFixed(hz % 1000 ? 1 : 0) + ' kHz' : hz + ' Hz');
let satSave = null;
function saveSat() { // at most once a frame while dragging
  if (satSave) return;
  satSave = requestAnimationFrame(() => { satSave = null; saveTone(); });
}
function setBand(b, change) {
  const bands = satBands();
  Object.assign(bands[b], change);
  settings.satBands = bandsText(bands);
  drawSat();
  saveSat();
}
// Crossover graph: log 20 Hz-20 kHz; each band's response, from the same Butterworth filters page.js runs.
const XG = { X0: 4, W: 292, Y0: 6, H: 84, TOP: 6, BOT: -30 };
const xAt = hz => XG.X0 + Math.log10(hz / 20) / 3 * XG.W;
const hzAt = x => 20 * Math.pow(10, (x - XG.X0) / XG.W * 3);
const yAt = db => XG.Y0 + (XG.TOP - Math.max(XG.BOT, Math.min(XG.TOP, db))) / (XG.TOP - XG.BOT) * XG.H;
function bandResponses(lo, hi, hz) { // [bass, mid, treble] in dB
  const bw = (fc, high) => { // 2nd-order Butterworth at s = j f/fc: (re, im)
    const w = hz / fc, dr = 1 - w * w, di = Math.SQRT2 * w, d = dr * dr + di * di;
    const nr = high ? -w * w : 1;
    return [nr * dr / d, -nr * di / d];
  };
  const l = bw(lo, false), h = bw(hi, true);
  const db = ([re, im]) => 20 * Math.log10(Math.max(Math.hypot(re, im), 1e-6));
  return [db(l), db([1 - l[0] - h[0], -l[1] - h[1]]), db(h)];
}
function drawSat() {
  const [lo, hi] = parseXo(settings.satXo), bands = satBands();
  for (const button of document.querySelectorAll('[data-satmode]')) button.setAttribute('aria-pressed', String(button.dataset.satmode === settings.satMode));
  el('satModeHint').textContent = SAT_HINTS[settings.satMode] || SAT_HINTS.stereo;
  let svg = '';
  for (const hz of [100, 1000, 10000]) {
    svg += '<line class="grid" x1="' + xAt(hz) + '" x2="' + xAt(hz) + '" y1="' + XG.Y0 + '" y2="' + (XG.Y0 + XG.H) + '"/>' +
      '<text x="' + xAt(hz) + '" y="' + (XG.Y0 + XG.H + 13) + '" text-anchor="middle">' + hzText(hz) + '</text>';
  }
  svg += '<line class="grid" x1="' + XG.X0 + '" x2="' + (XG.X0 + XG.W) + '" y1="' + yAt(0) + '" y2="' + yAt(0) + '"/>';
  const lines = [[], [], []];
  for (let x = XG.X0; x <= XG.X0 + XG.W; x += 2) bandResponses(lo, hi, hzAt(x)).forEach((db, b) => lines[b].push(x.toFixed(1) + ',' + yAt(db).toFixed(1)));
  lines.forEach((points, b) => {
    const off = bands[b].shape === 'off', colour = SAT_COLOURS[b][2];
    svg += '<polygon points="' + XG.X0 + ',' + yAt(XG.BOT) + ' ' + points.join(' ') + ' ' + (XG.X0 + XG.W) + ',' + yAt(XG.BOT) + '" fill="' + colour +
      '" fill-opacity="' + (off ? 0.06 : 0.22) + '"/><polyline points="' + points.join(' ') + '" fill="none" stroke="' + colour + '" stroke-width="1.5"' +
      (off ? ' stroke-opacity="0.45" stroke-dasharray="3 3"' : '') + '/>';
  });
  [lo, hi].forEach((hz, i) => {
    svg += '<circle class="xo-handle" cx="' + xAt(hz).toFixed(1) + '" cy="' + yAt(-3) + '" r="6"/>' +
      '<text class="val" x="' + xAt(hz).toFixed(1) + '" y="' + (yAt(-3) - 10) + '" text-anchor="' + (i ? 'start' : 'end') + '">' + hzText(hz) + '</text>';
  });
  el('xoGraph').innerHTML = svg;
  const ranges = ['below ' + hzText(lo), hzText(lo) + ' to ' + hzText(hi), 'above ' + hzText(hi)];
  bands.forEach((band, b) => {
    const box = el('satBand' + b), off = band.shape === 'off';
    box.querySelector('.range').textContent = ranges[b];
    box.querySelector('select').value = band.shape;
    for (const input of box.querySelectorAll('input')) input.disabled = off;
    for (const input of box.querySelectorAll('input[type="range"]')) {
      input.value = band[input.name];
      showOut(input, band.mix + '%');
    }
    const h = off ? null : harmonicsOf(bandCurve(band, TUBE_SPAN), 1, 1);
    let bars = '';
    (h || [-200, -200, -200, -200, -200]).forEach((db, i) => {
      const height = Math.max(0, Math.min(1, (db + 100) / 100)) * 40;
      bars += '<rect x="' + (2 + i * 16) + '" y="' + (44 - height).toFixed(1) + '" width="12" height="' + Math.max(1, height).toFixed(1) + '" rx="2" fill="' +
        SAT_COLOURS[b][i] + '"' + (off ? ' fill-opacity="0.3"' : '') + '><title>' + ORDINALS[i] + (h ? ': ' + pctText(db) : '') + '</title></rect>';
    });
    box.querySelector('svg').innerHTML = bars;
    box.querySelector('.line').textContent = h ? totalText(h) : 'Clean.';
  });
}
for (const button of document.querySelectorAll('[data-satmode]')) {
  button.addEventListener('click', () => { settings.satMode = button.dataset.satmode; drawSat(); saveTone(); });
}
[0, 1, 2].forEach(b => {
  const box = el('satBand' + b);
  box.querySelector('select').addEventListener('change', event => setBand(b, { shape: event.target.value }));
  for (const input of box.querySelectorAll('input[type="range"]')) input.addEventListener('input', () => setBand(b, { [input.name]: Number(input.value) }));
});
// Crossover handles: drag the nearer one; rounded to 10 Hz below 1 kHz, 100 Hz above.
let xoDrag = -1;
function dragXo(event) {
  const box = el('xoGraph').getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width * 300;
  const xo = parseXo(settings.satXo);
  if (xoDrag < 0) xoDrag = Math.abs(x - xAt(xo[0])) <= Math.abs(x - xAt(xo[1])) ? 0 : 1;
  const raw = hzAt(x), step = raw < 1000 ? 10 : 100;
  const [min, max] = SAT_XO[xoDrag];
  let hz = Math.round(Math.min(max, Math.max(min, raw)) / step) * step;
  hz = xoDrag ? Math.max(hz, Math.ceil(2 * xo[0] / 100) * 100) : Math.min(hz, Math.floor(xo[1] / 2 / 10) * 10); // an octave apart
  xo[xoDrag] = hz;
  if (xo.join(',') === settings.satXo) return;
  settings.satXo = xo.join(',');
  drawSat();
  saveSat();
}
el('xoGraph').addEventListener('pointerdown', event => {
  xoDrag = -1;
  el('xoGraph').setPointerCapture(event.pointerId);
  dragXo(event);
});
el('xoGraph').addEventListener('pointermove', event => { if (xoDrag >= 0) dragXo(event); });
el('xoGraph').addEventListener('pointerup', () => { xoDrag = -1; });
function showSatStatus(status) {
  if (!el('menu-sat').hidden) drawSat();
  if (!settings.satOn) say('satNote', '');
  else if (waiting('satNote', status)) return;
  else if (!status.satReady) say('satNote', status.padError && /sat/.test(status.padError) ? "Couldn't start the saturator: " + status.padError : 'Getting the saturator ready...');
  else say('satNote', 'The saturator is on.', 'good');
}
function showTubeStatus(status) {
  if (!el('menu-tube').hidden) drawTubeGraph();
  const on = !!TUBE_NAMES[settings.tube];
  if (!on) say('tubeNote', '');
  else if (waiting('tubeNote', status)) return;
  else if (!status.tubeReady) say('tubeNote', status.padError && /tube/.test(status.padError) ? "Couldn't start the tube: " + status.padError : 'Getting the tube ready...');
  else say('tubeNote', '');
}

/* ------------------------- the signal path's wire ------------------------- */

// Wire runs bubble to bubble through each centre (21 px down: see bubble CSS),
// each stretch coloured by the bubble it leaves. Hidden stages drop out.
const signalPath = document.querySelector('.path');
function bubbleColour(stage) { // a CSS colour, or '' for a bubble that isn't lit
  const purist = !!settings.unity;
  if (stage.classList.contains('item')) return stage.classList.contains('on') ? 'var(--tube-glow)' : ''; // Tone's effects glow amber, like a valve
  if (stage.dataset.group === 'tone') return !purist && stage.querySelector('.item.on') ? 'var(--tube-glow)' : ''; // lit by the effects inside
  if (stage.classList.contains('tone-mini')) return 'var(--tube-glow)'; // a row in folded Tone's list: always an effect that's on
  if (stage.dataset.group === 'attenuation') return purist || settings.trueVolume ? 'var(--live)' : 'var(--calm)';
  return purist ? 'var(--live)' : 'var(--calm)'; // Source and Output are always lit: blue, or green under Purist
}
// A stage's or effect's bubble: lit in its own colour, or ringed in the colour passing through it.
function paintBubble(stage, own, passing) {
  stage.classList.toggle('lit', !!own);
  stage.classList.toggle('amber', own === 'var(--tube-glow)'); // a Tone effect: the valve glow (CSS)
  stage.classList.toggle('through', !own && !!passing);
  stage.style.setProperty('--lit', own || passing || 'var(--groove)');
}
const onWire = colour => (colour === 'var(--tube-glow)' ? 'var(--calm)' : colour); // Tone glows amber, but the wire stays blue
function drawWire() {
  // An effect switching on or off slides its card (CSS); draw again once it has moved.
  const slid = Array.from(signalPath.querySelectorAll('.item')).map(item => +item.classList.contains('on')).join('');
  if (slid !== drawWire.slid) { if (drawWire.slid !== undefined) setTimeout(drawWire, 250); drawWire.slid = slid; }
  const box = signalPath.getBoundingClientRect();
  const X = 21; // the wire, through every button (see bubble CSS)
  const y = el => el.getBoundingClientRect().top - box.top;
  const segments = []; // straight runs, each in the colour of the sound on it ('' for none)
  const run = (y1, y2, colour) => { if (y2 > y1) segments.push({ y1, y2, colour }); };
  const tone = signalPath.querySelector(':scope > section[data-group="tone"]');
  // Folded Tone with effects on shows each one on as a card, so they're in view without opening it.
  if (tone) {
    const on = settings.unity ? [] : Array.from(tone.querySelectorAll('.item.on'));
    const list = el('toneList');
    const show = !tone.querySelector('details').open && on.length >= 1;
    const rows = on.map(item => {
      const label = item.querySelector('.switch.lead > span:last-child');
      const sub = label && label.querySelector('small');
      return [label ? label.firstChild.textContent.trim() : '', sub ? sub.textContent : '', item.id];
    });
    const key = show ? JSON.stringify(rows) : '';
    if (list.dataset.key !== key) {
      list.dataset.key = key;
      list.replaceChildren(...(show ? rows : []).map(([name, sub, id]) => {
        const row = document.createElement('div');
        row.className = 'tone-mini';
        row.dataset.item = id;
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'mini-dot';
        dot.setAttribute('aria-label', 'Turn ' + name + ' off');
        dot.title = 'Turn ' + name + ' off';
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'mini-open';
        open.title = 'Open Tone';
        open.textContent = name;
        if (sub) { const small = document.createElement('small'); small.textContent = sub; open.append(small); }
        row.append(dot, open);
        return row;
      }));
    }
    // Slides in only when Tone comes on from its off card (the button was beside the wire); folding
    // the open menu leaves the button where it already was, on the wire.
    if (show && list.hidden && tone.classList.contains('tone-off')) { list.classList.add('arrive'); setTimeout(() => list.classList.remove('arrive'), 300); }
    list.hidden = !show;
    el('toneToggle').setAttribute('aria-checked', String(on.length > 0));
    if (tone.classList.contains('tone-off') !== !on.length) {
      tone.classList.toggle('tone-off', !on.length); // off the wire (CSS)
      setTimeout(drawWire, 250); // after the .2 s slide
    }
  }
  // Every button on the wire, top to bottom: the stages, Tone's title, and Tone's effects (cards
  // when open, rows when folded). (Chrome keeps folded cards sized but unpainted: skip those.)
  const buttons = [];
  for (const stage of signalPath.querySelectorAll(':scope > section.stage')) {
    if (!stage.offsetParent) continue;
    if (stage === tone) paintBubble(stage, '', ''); // never on the wire: hidden with an effect on, floating off it without
    else buttons.push({ node: stage, at: y(stage) + 21 });
    if (stage !== tone) continue;
    const open = Array.from(stage.querySelectorAll('.item')).filter(item => item.offsetParent && !item.closest('details:not([open])'));
    const rows = Array.from(stage.querySelectorAll('.tone-mini')).filter(row => row.offsetParent);
    for (const node of open.length ? open : rows) {
      if (node.classList.contains('item') && !node.classList.contains('on')) { paintBubble(node, '', ''); continue; } // off: floats off the wire
      buttons.push({ node, at: y(node) + 21, effect: true });
    }
  }
  // A lit button sets the colour (blue processed, green untouched); an off one passes it through,
  // ringed but hollow. Amber joins two Tone effects that are both on; anything else is blue.
  const isOn = b => b.effect && (b.node.classList.contains('on') || b.node.classList.contains('tone-mini'));
  let signal = '';
  buttons.forEach((b, i) => {
    if (i) {
      const prev = buttons[i - 1];
      run(prev.at, b.at, isOn(prev) && isOn(b) ? 'var(--tube-glow)' : signal);
    }
    if (b.node.classList.contains('tone-mini')) return; // a folded row's dot is always amber (CSS)
    const own = bubbleColour(b.node);
    paintBubble(b.node, own, signal);
    if (own) signal = onWire(own);
  });
  const wires = Array.from(signalPath.querySelectorAll(':scope > .wire'));
  while (wires.length < segments.length) {
    const wire = document.createElement('i');
    wire.className = 'wire';
    signalPath.prepend(wire);
    wires.push(wire);
  }
  wires.forEach((wire, i) => {
    const s = segments[i];
    wire.hidden = !s;
    if (!s) return;
    wire.style.left = (X - 1) + 'px';
    wire.style.width = '2px';
    wire.style.top = s.y1 + 'px';
    wire.style.height = (s.y2 - s.y1) + 'px';
    wire.style.background = s.colour || '';
    wire.style.color = s.colour || '';
    wire.classList.toggle('lit', !!s.colour);
  });
}
if (typeof ResizeObserver === 'function') new ResizeObserver(() => requestAnimationFrame(drawWire)).observe(signalPath); // next frame: no observer loop

/* ------------------------- tone: the effect buttons ------------------------- */

// Switched off, an effect keeps its settings (tubeName, feedName, beefHz).
const tubePick = el('tubeName');
const MOVERS = { satOn: 'sat', convOn: 'conv' }; // switch -> card: in Customize, in Tone once on
const ITEMS = {
  beef: { on: () => !!beefHz(settings.beef), sub: () => beefName(settings.beef), menu: 'beefBox' },
  tube: { on: () => !!TUBE_NAMES[settings.tube], menu: 'menu-tube',
    sub: () => TUBE_NAMES[settings.tubeName] + (Number(settings.tubeDrive) ? ' · drive +' + settings.tubeDrive + ' dB' : '') },
  feed: { on: () => !!FEED_NAMES[settings.crossfeed], sub: () => settings.feedName, menu: 'menu-feed' },
  speed: { on: () => Number(settings.speed) !== 1, sub: () => times(Number(settings.speed)), menu: 'menu-speed' } // not a Tone effect: Tone's switch leaves it
};
function showItems() {
  for (const [key, item] of Object.entries(ITEMS)) {
    const on = item.on();
    document.querySelector('[data-item="' + key + '"]').setAttribute('aria-checked', String(on));
    el('item-' + key).classList.toggle('on', on);
    el('sub-' + key).textContent = on ? item.sub() : '';
    el(item.menu).hidden = !cardOpen(key, on);
  }
  if (!el('menu-tube').hidden) drawTubeGraph();
  // Tone lists effects in sound path order; Saturator and Convolution stay in Customize until on.
  const subs = { sat: () => (settings.satMode === 'stereo' ? 'stereo' : settings.satMode + ' only'), conv: () => settings.irName };
  for (const [key, card] of Object.entries(MOVERS)) {
    const on = !!settings[key];
    el('menu-' + card).hidden = !cardOpen(card, on);
    el('item-' + card).classList.toggle('on', on);
    el('sub-' + card).textContent = on ? subs[card]() : '';
    el(card + 'Away').hidden = !on;
    // Moved only when out of place: moving a card closes its open dropdown.
    if (!on && el('item-' + card).parentNode !== el(card + 'Home')) el(card + 'Home').append(el('item-' + card));
  }
  if (!el('menu-sat').hidden) drawSat();
  const tone = el('toneItems');
  const away = Object.entries(MOVERS).filter(([key]) => !settings[key]).map(([, card]) => 'item-' + card);
  const want = orderList().map(stage => el('item-' + stage)).filter(item => item && !away.includes(item.id));
  const have = [...tone.children].filter(child => child.classList.contains('item'));
  if (want.some((item, i) => have[i] !== item)) for (const item of want) tone.append(item);
  drawWire();
  if (tubePick.value !== settings.tubeName) tubePick.value = settings.tubeName;
  if (!el('menu-feed').hidden) drawFeedStage(); // blue on, grey off
}
// Cards open on switch-on, close on switch-off; clicking the name only folds.
const cardOpen = (key, on) => (key in layout.folded ? !layout.folded[key] : on);
document.addEventListener('click', event => {
  const row = event.target.closest('.path .switch.lead');
  if (!row || event.target.closest('.bubble') || event.detail === 0) return;
  event.stopImmediatePropagation();
  event.preventDefault();
  const key = row.dataset.item || MOVERS[row.dataset.key];
  layout.folded[key] = !el(ITEMS[key] ? ITEMS[key].menu : 'menu-' + key).hidden;
  saveLayout();
  showItems();
}, true);
async function saveTone() {
  showItems();
  await saveApply();
}
async function switchItem(key) {
  const on = !ITEMS[key].on();
  // Switching off leaves the card, so it never folds under the click.
  if (on) delete layout.folded[key];
  else if (!el(ITEMS[key].menu).hidden) layout.folded[key] = false;
  if (key === 'beef') {
    if (on) setBeef(Number(settings.beefHz) || 20, beefDb(), true); // also switches Purist off, like any B-Mode change
    else { settings.beef = 'off'; drawBeef(); saveApply(); }
  } else if (key === 'tube') {
    settings.tube = on ? settings.tubeName : 'off';
    saveTone();
  } else if (key === 'feed') {
    settings.crossfeed = on ? settings.feedName : 'off';
    saveTone();
  } else if (key === 'speed') {
    return setSpeed(on ? Number(settings.speedLast) || 1.25 : 1);
  }
  showItems();
}
for (const button of document.querySelectorAll('[data-item]')) {
  button.addEventListener('click', () => switchItem(button.dataset.item));
}
// Each model starts at 1% total harmonic at full level (the "Total harmonic" line): drive and mix
// per model, worked out with tubeHarmonics itself.
const HARMONICS_1PCT = { '300b': ['0', '40'], 845: ['0', '19'], '6sn7': ['0', '26'], '12au7': ['0', '30'], tape: ['0', '34'], vinyl: ['0', '39'] };
tubePick.addEventListener('change', () => {
  if (HARMONICS_1PCT[tubePick.value]) [settings.tubeDrive, settings.tubeMix] = HARMONICS_1PCT[tubePick.value];
  settings.tubeName = tubePick.value;
  showKnobs();
  if (TUBE_NAMES[settings.tube]) settings.tube = settings.tubeName;
  drawTubeGraph();
  saveTone();
});

// Peak guard not last is allowed, with a warning: what follows can clip.
const STAGE_NAMES = { beef: 'B-Mode', tube: 'Harmonics', sat: 'Saturator', feed: 'Crossfeed', conv: 'Convolution', pad: 'Gain', guard: 'Peak guard' };
const STAGES = Object.keys(STAGE_NAMES);
const orderList = () => {
  const list = String(settings.order).split(',');
  return list.length === STAGES.length && STAGES.every(stage => list.includes(stage)) ? list : STAGES.slice();
};
async function saveOrder(list) {
  settings.order = list.join(',');
  showOrder();
  await saveApply();
}
function moveStage(from, to) {
  const list = orderList();
  if (to < 0 || to >= list.length || from === to) return;
  list.splice(to, 0, list.splice(from, 1)[0]);
  saveOrder(list);
}
function showOrder() {
  const list = orderList();
  const box = el('order');
  box.textContent = '';
  const fixed = text => { const li = document.createElement('li'); li.className = 'fixed'; li.textContent = text; return li; };
  box.append(fixed('Source'));
  list.forEach((stage, i) => {
    const li = document.createElement('li');
    li.draggable = true;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = (i + 1) + '. ' + STAGE_NAMES[stage];
    const button = (label, to) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.setAttribute('aria-label', 'Move ' + STAGE_NAMES[stage] + (label === '↑' ? ' up' : ' down'));
      b.addEventListener('click', () => moveStage(i, to));
      return b;
    };
    li.append(name, button('↑', i - 1), button('↓', i + 1));
    li.addEventListener('dragstart', event => { event.dataTransfer.setData('text/plain', String(i)); li.classList.add('dragging'); });
    li.addEventListener('dragend', () => li.classList.remove('dragging'));
    li.addEventListener('dragover', event => event.preventDefault());
    li.addEventListener('drop', event => { event.preventDefault(); moveStage(Number(event.dataTransfer.getData('text/plain')), i); });
    box.append(li);
  });
  box.append(fixed('Output'));
  const after = list.slice(list.indexOf('guard') + 1).map(stage => STAGE_NAMES[stage]);
  el('orderWarn').hidden = !after.length;
  el('orderWarn').textContent = after.length ? '⚠ Peak guard isn\'t last: ' + after.join(', ') + ' can push the sound past full level and clip.' : '';
}
el('orderReset').addEventListener('click', () => saveOrder(STAGES.slice()));

// Keep the IR name and switch (Remove turns it off) in step with ir.html,
// so a save here doesn't undo it.
api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(changes.irName || changes.irInfo)) return;
  for (const key of ['irName', 'irInfo', 'convOn']) if (changes[key]) settings[key] = changes[key].newValue === undefined ? DEFAULTS[key] : changes[key].newValue;
  showSwitches();
  showConvStatus({});
});

// A Bandcamp player embedded in the page (activeTab lets the popup look at the page it was opened on).
async function embedsBandcamp(tab) {
  try {
    const [hit] = await api.scripting.executeScript({ target: { tabId: tab.id },
      func: () => !!document.querySelector('iframe[src*="bandcamp.com/EmbeddedPlayer"]') });
    return !!(hit && hit.result);
  } catch (_) { return false; } // can't look: ask for this site alone
}

// Other sites need the user's OK: a button asks the browser, then
// background.js loads BAE and reloads the tab.
async function siteAllowed(tab) {
  if (!tab || !/^https?:/.test(tab.url || '')) return true; // nothing to ask for here
  const url = new URL(tab.url);
  const origins = [url.origin + '/*'];
  if (/(^|\.)bandcamp\.com$/.test(url.hostname)) origins.push('https://*.bcbits.com/*'); // its audio's stream host (cors.json)
  else if (await embedsBandcamp(tab)) origins.push('https://bandcamp.com/*', 'https://*.bcbits.com/*'); // its player runs in a bandcamp.com frame
  try { if (await api.permissions.contains({ origins })) return true; } catch (_) { return true; }
  el('host').textContent = url.hostname;
  el('access').hidden = false;
  document.body.classList.add('locked');
  el('allow').addEventListener('click', async () => {
    try { if (await api.permissions.request({ origins })) inPanel ? location.reload() : window.close(); } catch (_) { /* declined */ }
  });
  return false;
}

(async () => {
  let tab = null;
  try {
    [tab] = await api.tabs.query({ active: true, currentWindow: true });
    if (tab && typeof tab.id === 'number') tabId = tab.id;
    host = new URL(tab.url).hostname.replace(/^www\./, ''); // until the page says
  } catch (_) { /* no tab */ }
  if (tab && api.sidePanel && !inPanel) {
    const open = el('openPanel');
    open.hidden = false;
    open.addEventListener('click', () => api.sidePanel.open({ windowId: tab.windowId }).then(() => window.close(), () => {}));
  }
  // ponytail: everything here is drawn for one tab, so the panel redraws when that changes
  if (inPanel && tab) {
    api.tabs.onActivated.addListener(info => { if (info.windowId === tab.windowId) location.reload(); });
    api.tabs.onUpdated.addListener((id, change) => { if (id === tab.id && change.status === 'complete') location.reload(); });
  }
  if (!(await siteAllowed(tab))) return;
  try { Object.assign(settings, await api.storage.local.get({ ...DEFAULTS, bypassFull: false })); } catch (_) { /* defaults */ }
  const upgrade = upgradeSaturator(settings); // 5.3: the saturators moved into Custom
  if (Object.keys(upgrade).length) {
    Object.assign(settings, upgrade);
    api.storage.local.set(upgrade).catch(() => {});
  }
  if (!TUBE_NAMES[settings.tube]) settings.tube = 'off'; // 4.1 test builds had two 300B choices
  if (TUBE_NAMES[settings.tube]) settings.tubeName = settings.tube;
  if (!TUBE_NAMES[settings.tubeName]) settings.tubeName = DEFAULTS.tubeName;
  if (!(Number(settings.tubeDrive) <= 12)) settings.tubeDrive = '12'; // 5.2 saturators went to +24
  if (!SAT_MODES.includes(settings.satMode)) settings.satMode = 'stereo';
  if (FEED_NAMES[settings.crossfeed]) settings.feedName = settings.crossfeed;
  if (!FEED_NAMES[settings.feedName]) settings.feedName = DEFAULTS.feedName;
  // Same one-time 3.6 change as bridge.js: Bypass attenuation is now full
  // level, so it starts off for anyone who had the old one on.
  if (!settings.bypassFull) {
    Object.assign(settings, { trueVolume: false, bypassFull: true });
    api.storage.local.set({ trueVolume: false, bypassFull: true }).catch(() => {});
  }
  showSwitches();
  showPickers();
  showFeed();
  showBeef();
  showPath();
  showGuard();
  showSpeed();
  loadOutputs();
  check();
  setInterval(check, 1000);
})();

// Presets: Tone's settings saved under a name, each with a share link (preset.js). Newest first, at most 50.
const presetList = el('presetList');
const presetNote = el('presetNote');
let savedPresets = [];
function showPresets() {
  presetList.replaceChildren(...savedPresets.map((preset, i) => {
    const row = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = preset.name; // names come from links anyone can write: text only
    const read = Preset.read(preset.link);
    name.title = read ? Preset.describe(read.values).join('\n') : '';
    const button = (text, label, run) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.setAttribute('aria-label', label + ' ' + preset.name);
      b.addEventListener('click', run);
      return b;
    };
    row.append(name,
      button('Use', 'Use', () => usePreset(preset)),
      button('Copy link', 'Copy the link for', () => copyPreset(preset)),
      button('×', 'Delete', () => savePresets(savedPresets.filter((_, j) => j !== i), 'Deleted “' + preset.name + '”.')));
    return row;
  }));
  el('peek-presets').textContent = savedPresets.length ? String(savedPresets.length) : '';
}
async function savePresets(list, note) {
  savedPresets = list.slice(0, 50);
  showPresets();
  presetNote.textContent = note;
  try { await api.storage.local.set({ presets: savedPresets }); } catch (_) { presetNote.textContent = 'Couldn’t save the presets.'; }
}
async function usePreset(preset) {
  const read = Preset.read(preset.link);
  if (!read) { presetNote.textContent = 'This preset can’t be read.'; return; }
  try { await api.storage.local.set({ ...read.values, unity: false, unityAt: Date.now() }); } catch (_) { return; }
  location.reload(); // every card redraws from the new settings
}
async function copyPreset(preset) {
  try {
    await navigator.clipboard.writeText(preset.link);
    presetNote.textContent = 'Link for “' + preset.name + '” copied.';
  } catch (_) {
    presetNote.textContent = preset.link; // no clipboard: show it to copy by hand
  }
}
el('presetForm').addEventListener('submit', event => {
  event.preventDefault();
  const name = Preset.cleanName(el('presetName').value);
  if (!name) return;
  const link = Preset.link(name, settings);
  const replaced = savedPresets.some(p => p.name === name);
  savePresets([{ name, link }, ...savedPresets.filter(p => p.name !== name)], (replaced ? 'Updated “' : 'Saved “') + name + '”.');
  el('presetName').value = '';
});
api.storage.local.get({ presets: [] }).then(got => {
  savedPresets = Array.isArray(got.presets) ? got.presets.filter(p => p && typeof p.name === 'string' && typeof p.link === 'string') : [];
  showPresets();
}, () => {});
api.storage.onChanged.addListener((changes, area) => { // added from a link while this is open
  if (area === 'local' && changes.presets && Array.isArray(changes.presets.newValue)) { savedPresets = changes.presets.newValue; showPresets(); }
});
