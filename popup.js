// SPDX-License-Identifier: MPL-2.0
// BAE. Copyright (C) 2026 ETA Audio LLC.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

const api = globalThis.browser || globalThis.chrome;
const DEFAULTS = {
  codecs: {}, // per site: { 'youtube.com': { audioCodec, videoCodec } }
  trueVolume: false, showCodec: true, showAttenuation: true, showSpeed: true, showBuffer: false,
  speed: 1, pitchCorrection: true, unity: false, unityAt: 0, crossfeed: 'off', beef: 'off', beefDb: '12', beefHz: '20', guardMode: 'limiter', audioPath: 'tap',
  outputId: '', outputLabel: '',
  feedDb: '6', feedHz: '700', feedUs: '280', feedRes: '6', feedSrc: '0', order: 'beef,tube,feed,conv,pad,guard',
  convOn: false, convMix: '100', convTrim: '0', convDelay: '0', convLength: '100', convChannels: 'file', convNorm: true,
  tube: 'off', tubeDrive: '0', tubeMix: '100',
  tubeName: '300b', feedName: 'medium', tubeCustom: '-40,-58,-73,-86,-98', tubePhase: '1,1,1,1,1', tubeBase: '300b', // Custom: levels, phases, the model it started from // the tube and crossfeed picked, kept while they are switched off
  irName: '', irInfo: '' // the response itself (irData) is stored apart: it can be megabytes
};
const settings = { ...DEFAULTS };
const el = id => document.getElementById(id);
const switches = Array.from(document.querySelectorAll('.switch[data-key]'));
const percent = value => Math.round(value * 100) + '%';
const MINUS = '\u2212';

let tabId = null;
let reloadingUntil = 0;
let host = ''; // the site the codec menus are for, as the page names it
const chosen = key => (settings.codecs[host] || {})[key] || 'auto'; // a site never set plays on Auto
let site = 'youtube'; // which player the popup is looking at: 'youtube' | 'spotify' | 'other'

async function ask(message) {
  if (tabId === null) return null;
  try {
    return (await api.tabs.sendMessage(tabId, message)) || null;
  } catch (_) {
    return null; // no YouTube page in this tab, or no access to it
  }
}

function showSwitches() {
  showKnobs();
  showOrder();
  for (const button of switches) {
    button.setAttribute('aria-checked', String(!!settings[button.dataset.key]));
    // 0 dB bypass overrides the ordinary attenuation bypass, so that one is
    // greyed out while 0 dB is on.
    if (button.dataset.key === 'trueVolume') button.disabled = !!settings.unity;
    if (button.dataset.key === 'pitchCorrection') button.disabled = !!settings.unity;
  }
  // Purist supersedes everything that alters the sound: those sections are
  // dimmed and locked while it is on. Their own settings are kept for later.
  const purist = !!settings.unity;
  volumeAlert();
  for (const key of ['attenuation', 'tone']) {
    const section = document.querySelector('section[data-group="' + key + '"]');
    section.classList.toggle('superseded', purist);
    for (const control of section.querySelectorAll('button, input, select')) if (!control.closest('.keep')) control.disabled = purist;
  }
  speedRange.disabled = !!settings.unity;
  el('speedZone').classList.toggle('off', !!settings.unity);
  for (const preset of presets) preset.disabled = !!settings.unity;
  showItems();
  foldForPurist();
  // Purist: nothing is processed, so Tone is out of sight altogether.
  document.querySelector('section[data-group="tone"]').hidden = purist || layout.hidden.includes('tone');
  document.body.classList.toggle('is-purist', purist); // the path's bubbles glow for Source, Volume and Output
  document.body.classList.toggle('is-bypassed', purist || !!settings.trueVolume); // Volume's bubble goes green
  drawWire();
}

function say(id, text, tone) {
  el(id).textContent = text;
  el(id).className = 'line' + (tone ? ' ' + tone : '');
  if (id === 'verdict') volumeAlert();
}

// Volume's mark shows for one thing only: the level going above 0 dB, where it
// can clip. Everything else is said calmly in the line under the meter.
function volumeAlert() {
  const over = typeof lastTotal === 'number' && lastTotal > 0.05 && !settings.unity;
  const text = over ? 'Playing ' + Math.abs(lastTotal).toFixed(1) + ' dB above full level, where it can clip. Lower Gain, or press Set to 0 dB.' : '';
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

// Every codec the menus know, with a type to ask this browser about. The
// popup asks the browser itself, so the menus are full even before the page
// has reported anything.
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

// The codec menus: codecs the site offered first, by name; then every other
// codec this browser plays, as "(Force) name". Rebuilt only when that changes.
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

// Where the popup's figures came from, in one sentence.
const SOURCE = {
  stream: 'Read from the stream itself.',
  hls: 'Read from the stream\'s playlist and header.',
  file: 'Read from the audio file.',
  hidden: 'This player streams out of the extension\'s sight: the bit rate is measured, the codec is a best guess.'
};

// "FLAC · 24-bit · 96 kHz · 2116 kbps"
const audioLine = s => [s.audioName && s.audioName + (s.likely ? ' (likely)' : ''), s.audioBits ? s.audioBits + '-bit' : '',
  s.audioRate ? s.audioRate / 1000 + ' kHz' : '', s.audioKbps ? s.audioKbps + ' kbps' : ''].filter(Boolean).join(' · ');

// One sentence about a forced codec, or '' when there is nothing to say.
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

// Lyte on this page too: per codec, its pick applies wherever it made one.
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
  const lyte = ['audio', 'video'].filter(k => lytePicks[k] !== 'auto').map(k => codecLabel(k, lytePicks[k]) + ' ' + k);
  say('siteNote', (host ? 'For ' + host + '. Other sites stay on Auto.' : '') +
    (lyte.length ? ' Lyte picked ' + lyte.join(' and ') + " here, and Lyte's pick wins." : ''));
}

for (const [key, select] of Object.entries(pickers)) {
  select.addEventListener('change', async () => {
    settings.codecs = { ...settings.codecs, [host]: { ...settings.codecs[host], [key]: select.value } };
    if (chosen('audioCodec') === 'auto' && chosen('videoCodec') === 'auto') delete settings.codecs[host];
    try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
    const reply = await ask({ type: 'yta-apply', settings });
    if (reply) {
      // Players pick their formats when the page loads, so load it again.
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
  say('codec', notes.length ? notes.join(' ') : SOURCE[status.how] || '', notes.length ? 'bad' : '');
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

// dB with a sign; anything within 0.05 dB of zero reads as 0 dB.
const signedDb = db => (Math.abs(db) < 0.05 ? '0 dB' : (db > 0 ? '+' : MINUS) + Math.abs(db).toFixed(1) + ' dB');

// The level that actually leaves the browser: the element's volume, then every
// effect stage after it (padded bits, B-Mode's headroom, clip guard). Crossfeed
// leaves centred sound alone, so it gets its own row, for sound panned to one side.
function showTrueLevel(status) {
  const s = status && status.stages;
  const playing = status && typeof status.real === 'number' && status.real > 0 && !status.muted;
  if (!playing) { lastTotal = null; showStats('stages', []); return; }
  const volume = 20 * Math.log10(status.real);
  const total = volume + (s ? s.pad + s.beef + s.guard : 0);
  lastTotal = total;
  volumeAlert();
  el('padWarn').hidden = !(padDb > 0 && total > 0.05); // only while gain has actually taken it past full level
  showDb(signedDb(total), Math.abs(total) < 0.05 ? 'full level' : total < 0 ? 'goal 0 dB' : 'above full level');
  level('real', Math.pow(10, total / 20)); // the green bar shows the same true level, as a share of full scale
  if (!s) { showStats('stages', []); return; }
  const rows = [['Volume', signedDb(volume)]];
  if (s.pad) rows.push(['Gain', signedDb(s.pad)]);
  if (s.beef) rows.push(['B-Mode headroom', signedDb(s.beef)]);
  if (s.guard <= -0.05) rows.push(['Clip guard, now', signedDb(s.guard)]);
  if (s.feed) rows.push(['Crossfeed, panned sound', signedDb(s.feed)]);
  showStats('stages', rows.length > 1 ? rows : []);
}

function showAttenuation(status) {
  showAttenuationSteps(status);
  showTrueLevel(status);
}

function showAttenuationSteps(status) {
  const unity = settings.unity && status.canPatch;
  const full = (settings.unity || settings.trueVolume) && status.canPatch; // both play at 100%
  const who = settings.unity ? 'Purist' : 'Bypassed';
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
    say('verdict', 'Bypassed: playing at full level; the volume slider ' +
      (reduced ? 'and the site\'s ' + amount + ' turn-down are' : 'is') + ' ignored.', 'good');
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
  showSpeed();
  try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
  render(await ask({ type: 'yta-apply', settings }));
}

speedRange.addEventListener('input', () => setSpeed(parseFloat(speedRange.value)));
for (const button of presets) {
  button.addEventListener('click', () => setSpeed(Number(button.dataset.speed)));
}


// The speed can also change on the page while the popup is open.
api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.speed) return;
  const speed = Number(changes.speed.newValue);
  if (isFinite(speed) && speed !== settings.speed) {
    settings.speed = speed;
    showSpeed();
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

function option(value, text) {
  const item = document.createElement('option');
  item.value = value;
  item.textContent = text;
  return item;
}

// info comes from bridge.js: { supported, devices: [{id, label}], named, selected, current, error? }
function showOutputs(info) {
  outputSelect.textContent = '';
  outputSelect.append(option('', 'System default'));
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
    outputSelect.append(option(device.id, device.label || 'Output ' + (index + 1)));
  });
  const selected = info.selected || '';
  if (selected && !info.devices.some(device => device.id === selected)) {
    outputSelect.append(option(selected, (settings.outputLabel || 'Saved device') + ' (not connected)'));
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
  el('padNow').textContent = padDb ? (padDb > 0 ? '+' : MINUS) + Math.abs(padDb) + ' dB' : '0 dB';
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
// Set to 0 dB: the gain that brings the reading above to exactly full level.
let lastTotal = null; // the level playing now, in dB (showTrueLevel)
el('padZero').addEventListener('click', () => { if (lastTotal !== null) setPad(padDb - lastTotal); });

// Crossfeed, for headphones.
const FEED_NAMES = { light: 'light', medium: 'medium', strong: 'strong', custom: 'custom', mono: 'mono', resistor: 'resistor' };
const FEED_PRESETS = { light: '9.5', medium: '6', strong: '4.5' }; // dB below the direct sound, at 700 Hz and 280 µs (page.js)
const FEED_HEAD_US = 630; // the most a real head delays sound between the ears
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
// A preset puts its values on the sliders, so moving one carries on from there as Custom.
for (const button of feedButtons) {
  button.addEventListener('click', async () => {
    const name = button.dataset.feed;
    settings.feedName = name;
    if (FEED_PRESETS[name]) Object.assign(settings, { feedDb: FEED_PRESETS[name], feedHz: '700', feedUs: '280' });
    if (FEED_NAMES[settings.crossfeed]) settings.crossfeed = name;
    showKnobs();
    showItems();
    showFeed();
    try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
    render(await ask({ type: 'yta-apply', settings }));
  });
}

// Where the sound sits: the recording's instruments as dots on a stage that
// opens out of the head as crossfeed grows. The delay sets the width, by the
// 630 µs head (sin of the angle); the amount how far the sound leaves the head.
const FEED_DOTS = [[-0.95, 0.15], [-0.6, 0.55], [-0.3, 0.95], [0, 0.3], [0.05, 0.75], [0.35, 1], [0.65, 0.45], [0.9, 0.1],
  [-0.15, 0.05], [0.5, 0.8], [-0.8, 0.85], [0.2, 0.5], [-0.45, 0.25], [0.8, 0.7], [-0.05, 0.55]];
// Resistor: the circuit itself, and what each resistor value lets through.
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
  // The level against the resistor, for this source: 1 Ω to 1 MΩ, 0 to -140 dB.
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
  // Switched off, the drawing keeps the picked setting's shape, in grey, so on and off only change colour.
  const mono = name === 'mono', resistor = name === 'resistor';
  const db = name === 'mono' ? 0 : resistor ? 20 * Math.log10(1 + Math.pow(10, settings.feedRes - settings.feedSrc)) : Number(settings.feedDb);
  const us = resistor ? 0 : Number(settings.feedUs), hz = Number(settings.feedHz);
  const k = Math.min(1, Math.pow(10, -db / 20) / 0.6), e = Math.pow(k, 0.7), m = mono ? 1 : 0;
  const angle = resistor ? 6 : Math.asin(Math.min(1, us / FEED_HEAD_US)) * 180 / Math.PI;
  const dull = resistor ? 0 : Math.min(1, 700 / hz), far = !resistor && !mono && us > FEED_HEAD_US;
  const cx = 150, FRONT = 124, DEEP = 88, SQ = 18;
  const sinA = Math.sin(Math.max(angle, 6) * Math.PI / 180);
  const half = mono ? 16 : 132 * sinA, depth = mono ? DEEP : DEEP * e * (0.6 + 0.4 * dull);
  const hw = t => Math.min(146, half * 1.12 * (1 + 0.25 * t)), back = FRONT - depth, bow = mono ? 0 : e * 40 * Math.pow(sinA, 1.3);
  const yAt = (base, pan, t) => base - bow * (1 + 0.4 * t) * (1 - pan * pan);
  const edge = (base, t, dir) => Array.from({ length: 25 }, (_, i) => {
    const p = dir > 0 ? -1 + i / 12 : 1 - i / 12;
    return (i || dir < 0 ? 'L' : 'M') + (cx + p * hw(t)).toFixed(1) + ' ' + yAt(base, p, t).toFixed(1);
  }).join('');
  const blue = on ? 'var(--calm)' : 'var(--soft)', line = far && on ? 'var(--asked)' : blue;
  let svg = '';
  if (e > 0.02) svg += `<path d="${edge(FRONT + 7, 0, 1)}${edge(back, 1, -1)}Z" style="fill:${blue};fill-opacity:${0.1 * e};stroke:${blue};stroke-opacity:${0.35 * e}" stroke-dasharray="3 3"/>`;
  const sx = half * (1 - m) * (0.3 + 0.7 * e), sp = sx / Math.max(1, hw(0));
  for (const side of [-1, 1]) {
    const x = cx + side * sx, y = yAt(FRONT, sp, 0) + (1 - e) * 14;
    svg += `<rect x="${(x - SQ / 2).toFixed(1)}" y="${(y - SQ / 2).toFixed(1)}" width="${SQ}" height="${SQ}" rx="4" style="fill:none;stroke:${line};stroke-opacity:.85" stroke-width="1.5" stroke-dasharray="4 3"/>`;
    if (side > 0 && !mono && !resistor) svg += `<text x="${(x + SQ / 2 + 4).toFixed(1)}" y="${(y + 3).toFixed(1)}">${Math.round(angle)}°</text>`;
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
  else if (settings.unity) say('feedNote', 'Purist is on: crossfeed is off.');
  else if (status.padCan === false) say('feedNote', 'This browser has no audio engine to do this with.');
  else if (!status.padOn) say('feedNote', 'Click the video once to start it. Browsers hold new audio processing until you touch the page.', 'bad');
  else say('feedNote', 'Crossfeed is on', 'good');
}

// B-Mode: a bass shelf, drawn as a graph. Off, 10, 20 and 40 Hz are fixed presets
// at +12 dB; dragging the axis lenses or the point makes a custom shelf of any whole
// Hz from 5 to 500 (red past 100, where it reaches beyond the bass) and any amount from a 12 dB cut to a 12 dB lift.
// settings.beef is the Hz in use or 'off'; settings.beefDb the amount;
// settings.beefHz remembers the Hz while B-Mode is off.
const beefBox = el('beefBox');
const beefGraph = el('beefGraph');
const beefButtons = Array.from(document.querySelectorAll('[data-beef]'));
const BEEF_PRESETS = [10, 20, 40];
const BEEF_HZ = [5, 500];
const BEEF_BASS_TOP = 100; // past this the shelf reaches into the mids: drawn red
const BEEF_DB = [-12, 12];
const beefHz = v => (Number.isInteger(Number(v)) && v >= 5 && v <= 500 ? Number(v) : 0); // 0 means off
const beefDb = () => { const db = Number(settings.beefDb); return Number.isInteger(db) && db >= -12 && db <= 12 ? db : 12; };
const signedDbText = db => (db > 0 ? '+' : db < 0 ? MINUS : '') + Math.abs(db) + ' dB';
const beefName = v => (beefHz(v) ? signedDbText(beefDb()) + ' at ' + beefHz(v) + ' Hz' : '');
// The lift of page.js's beefShelf at f Hz, in dB: `db` at hz, levelling off 2 dB further. Keep in step with page.js.
function beefLiftDb(hz, f, db) {
  if (!db) return 0;
  const amount = Math.abs(db), top2 = Math.pow(10, (amount + 2) / 10), at = Math.pow(10, amount / 10);
  const pole2 = hz * hz * (at - 1) / (top2 - at);
  return Math.sign(db) * 10 * Math.log10((top2 * pole2 + f * f) / (pole2 + f * f));
}
// Graph: 5 Hz to 1 kHz on a log scale across, -15 to +15 dB up. The axis labels are the sliders:
// a lens rides the Hz row (ly) and the dB column (lx), magnifying the value it sits on.
const G = { x0: 46, x1: 296, yt: 8, yb: 160, fLo: 5, fHi: 1000, dbHi: 15, dbLo: -15, lx: 21, ly: 180 };
const gx = f => G.x0 + (G.x1 - G.x0) * Math.log(f / G.fLo) / Math.log(G.fHi / G.fLo);
const gy = db => G.yt + (G.yb - G.yt) * (G.dbHi - db) / (G.dbHi - G.dbLo);
const fAt = x => G.fLo * Math.pow(G.fHi / G.fLo, (x - G.x0) / (G.x1 - G.x0));
const dbAt = y => G.dbHi - (y - G.yt) * (G.dbHi - G.dbLo) / (G.yb - G.yt);
const clampTo = (v, [lo, hi]) => Math.min(hi, Math.max(lo, Math.round(v)));
// Purist draws everything sinking to flat: beefScale runs 1 -> 0 as it comes on.
let beefScale = settings.unity ? 0 : 1;
let beefShownPurist = null;
let beefAnim = 0;
let beefDrag = null;
let beefHover = 0;
let beefFocus = null;
let leftPurist = false;

function beefState() {
  const on = beefHz(settings.beef);
  const hz = on || beefHz(settings.beefHz) || 20;
  const db = beefDb();
  return { on: !!on, hz, db, custom: db !== 12 || !BEEF_PRESETS.includes(hz) };
}

function drawBeef() {
  const { on, hz, db, custom } = beefState();
  const purist = !!settings.unity;
  beefBox.classList.toggle('purist', purist);
  beefBox.classList.toggle('cut', on && db < 0);
  beefBox.classList.toggle('high', on && hz > BEEF_BASS_TOP);
  for (const button of beefButtons) {
    const v = button.dataset.beef;
    button.setAttribute('aria-pressed', String(v === 'off' ? !on : on && !custom && hz === Number(v)));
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
  const shown = db * beefScale;
  const x = gx(hz), y = gy(shown), accent = on ? 'var(--acc)' : 'var(--soft)';
  // Labels near a lens fade out, so the lens has the spot to itself.
  const fade = (dist, near, far) => (dist < near ? 0 : Math.min(1, dist / far));
  for (const f of [10, 20, 40, 100, 200, 500, 1000]) {
    add(beefGraph, 'line', { x1: gx(f), x2: gx(f), y1: G.yt, y2: G.yb, stroke: 'var(--groove)' });
    add(beefGraph, 'text', { x: gx(f), y: G.ly + 4, 'text-anchor': 'middle', opacity: fade(Math.abs(gx(f) - x), 30, 60) }, f >= 1000 ? '1k' : f);
  }
  for (const d of [-12, -6, 0, 6, 12]) {
    add(beefGraph, 'line', { x1: G.x0, x2: G.x1, y1: gy(d), y2: gy(d), stroke: d ? 'var(--groove)' : 'var(--soft)', 'stroke-opacity': d ? 1 : 0.5 });
    add(beefGraph, 'text', { x: G.lx, y: gy(d) + 4, 'text-anchor': 'middle', opacity: fade(Math.abs(gy(d) - y), 22, 46) }, d ? (d > 0 ? '+' : MINUS) + Math.abs(d) : '0');
  }
  // Past 100 Hz the shelf reaches beyond the bass: marked red along the bottom, only once the shelf is there.
  if (hz > BEEF_BASS_TOP) add(beefGraph, 'line', { x1: gx(BEEF_BASS_TOP), x2: gx(BEEF_HZ[1]), y1: G.yb, y2: G.yb, stroke: 'var(--alarm)', 'stroke-width': 2, 'stroke-opacity': 0.5 });
  const path = (h, d, s) => {
    let p = '';
    for (let i = 0; i <= 80; i++) {
      const f = G.fLo * Math.pow(G.fHi / G.fLo, i / 80);
      p += (i ? 'L' : 'M') + gx(f).toFixed(1) + ' ' + gy(beefLiftDb(h, f, d) * s).toFixed(1);
    }
    return p;
  };
  // While bypassed, a faint outline keeps the saved shelf in view.
  if (on && beefScale < 1) {
    add(beefGraph, 'path', { d: path(hz, db, 1), fill: 'none', stroke: 'var(--acc)', 'stroke-width': 1, 'stroke-dasharray': '2 4', opacity: (1 - beefScale) * 0.5, 'pointer-events': 'none' });
  }
  const curve = (h, d, lit, dashed, pick) => {
    const p = path(h, d, beefScale);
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
  // The three presets always; the custom shelf too when it is in use. The lit curve goes on top.
  const lit = on && !custom ? hz : 0;
  for (const p of [...BEEF_PRESETS.filter(h => h !== lit), ...BEEF_PRESETS.filter(h => h === lit)]) {
    curve(p, 12, p === lit, false, () => pickBeef(p));
  }
  if (custom) curve(hz, db, on, true, () => setBeef(hz, db, true));

  const guide = { stroke: accent, 'stroke-dasharray': '2 3', 'stroke-opacity': 0.6, 'pointer-events': 'none' };
  add(beefGraph, 'line', { x1: x, x2: x, y1: y, y2: G.ly - 17, ...guide });
  add(beefGraph, 'line', { x1: G.lx + 18, x2: x, y1: y, y2: y, ...guide });

  const dot = add(beefGraph, 'circle', { cx: x, cy: y, r: beefDrag === 'dot' ? 7 : 5.5, fill: accent, stroke: 'var(--paper)', 'stroke-width': 2, style: 'cursor: move' });
  dot.addEventListener('pointerdown', e => startDrag(e, 'dot', q => setBeef(fAt(q.x), dbAt(q.y), false)));

  // A lens: a ring on the axis that magnifies the value under it. Drag it, or focus it and use the arrows.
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
  const dbShown = Math.round(shown);
  lens('db', G.lx, y, dbShown ? (dbShown > 0 ? '+' : MINUS) + Math.abs(dbShown) : '0', 'dB', 'ns-resize', 'B-Mode amount', BEEF_DB, db,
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
// Dragging only redraws; the setting is saved and sent once, on letting go.
beefGraph.addEventListener('pointerup', () => {
  if (!beefDrag) return;
  beefDrag = null;
  beefGraph.onpointermove = null;
  saveBeef();
});

function animateBeef(to) {
  cancelAnimationFrame(beefAnim);
  const from = beefScale, t0 = performance.now();
  const step = t => {
    const p = Math.min(1, (t - t0) / 450);
    beefScale = from + (to - from) * (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
    drawBeef();
    if (p < 1) beefAnim = requestAnimationFrame(step);
  };
  beefAnim = requestAnimationFrame(step);
}

function showBeef() {
  const purist = !!settings.unity;
  if (beefShownPurist !== null && beefShownPurist !== purist) animateBeef(purist ? 0 : 1);
  else if (beefShownPurist === null) beefScale = purist ? 0 : 1;
  if (purist) leftPurist = false;
  beefShownPurist = purist;
  if (!beefDrag) drawBeef();
}

// Changing B-Mode while Purist is on switches Purist off and uses the new shelf.
function leavePurist(instant) {
  if (!settings.unity) return;
  settings.unity = false;
  settings.unityAt = Date.now();
  leftPurist = true;
  setTimeout(() => { leftPurist = false; }, 4000); // the note says so briefly, then just the shelf
  beefShownPurist = false;
  if (instant) { cancelAnimationFrame(beefAnim); beefScale = 1; } else animateBeef(1);
  showSwitches();
}
async function saveBeef() {
  try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
  render(await ask({ type: 'yta-apply', settings }));
}
function setBeef(hz, db, save) {
  hz = clampTo(hz, BEEF_HZ);
  settings.beef = settings.beefHz = String(hz);
  settings.beefDb = String(clampTo(db, BEEF_DB));
  leavePurist(!save);
  drawBeef();
  if (save) saveBeef();
}
function pickBeef(hz) {
  setBeef(hz, 12, true);
}
for (const button of beefButtons) {
  const v = button.dataset.beef;
  button.addEventListener('click', () => {
    if (v !== 'off') return pickBeef(Number(v));
    settings.beef = 'off'; // keeps beefHz and beefDb for next time; Purist is left as it is
    drawBeef();
    saveBeef();
  });
  if (v === 'off') continue;
  button.addEventListener('mouseenter', () => { beefHover = Number(v); drawBeef(); });
  button.addEventListener('mouseleave', () => { beefHover = 0; drawBeef(); });
}

function showBeefStatus(status) {
  showBeef();
  const { on, db } = beefState();
  const what = beefName(settings.beef);
  if (!on) say('beefNote', 'Off');
  else if (settings.unity) say('beefNote', 'Bypassed by Purist', 'on');
  else if (status.padCan === false) say('beefNote', 'This browser has no audio engine to do this with.');
  else if (!status.padOn) say('beefNote', 'Click the video once to start it. Browsers hold new audio processing until you touch the page.', 'bad');
  else {
    const lead = leftPurist ? 'Purist off · ' : '';
    if (!db) say('beefNote', lead + 'Flat', 'on');
    else if (beefHz(settings.beef) > BEEF_BASS_TOP) say('beefNote', lead + what + ' · past the bass', 'on');
    else if (db < 0) say('beefNote', lead + what + ' · bass cut', 'on');
    else say('beefNote', lead + what + ' · level ' + MINUS + (status.beefRoom || db) + ' dB', 'on');
  }
}

// Clip guard: which kind, whether it is doing anything, and how much.
const guardSelect = el('guardMode');
const GUARD_NAMES = { limiter: 'Intelligent', cap: 'Gain limit', off: 'Off' };
function showGuard() {
  guardSelect.value = GUARD_NAMES[settings.guardMode] ? settings.guardMode : 'limiter';
}
guardSelect.addEventListener('change', async () => {
  settings.guardMode = guardSelect.value;
  try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
  render(await ask({ type: 'yta-apply', settings }));
});

function showGuardStatus(status) {
  showGuard();
  const minus = '\u2212';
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
  // One line that only changes its number, so the panel doesn't jump as peaks come and go.
  else say('guardNote', 'On. Holding peaks back: ' + minus + (status.guardDb >= 0.1 ? status.guardDb : 0).toFixed(1) + ' dB', 'good');
}

// Audio path: which way the sound gets into the engine. Read by the page when it loads.
const pathSelect = el('audioPath');
const PATH_NAMES = { tap: 'Tap', capture: 'Stream capture', rebuild: 'Rebuild' };
function showPath() {
  pathSelect.value = settings.unity || !PATH_NAMES[settings.audioPath] ? 'tap' : settings.audioPath;
  pathSelect.disabled = !!settings.unity; // Purist plays through Tap only
}
pathSelect.addEventListener('change', async () => {
  settings.audioPath = pathSelect.value;
  try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
  render(await ask({ type: 'yta-apply', settings }));
});

// Set out label/value rows in the stats grid. Rows are reused, so a figure
// that changes only rewrites its own cell.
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
  const minus = '\u2212';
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
    rows.push(['Frames read', String(figures.frames)]);
    if (typeof figures.decoded === 'number') rows.push(['Decoded ahead', figures.decoded.toFixed(1) + ' s']);
    if (typeof figures.off === 'number') {
      rows.push(['Sync', (figures.off < 0 ? minus : figures.off > 0 ? '+' : '') + Math.abs(figures.off) + ' ms']);
      rows.push(['Re-aligned', figures.lineUps + (figures.lineUps === 1 ? ' time' : ' times')]);
    }
    if (figures.state === 'stopped') {
      note = 'Stopped: ' + figures.why + '. The video is playing its own sound.';
      tone = 'bad';
      // Nothing in this section is being applied, whatever the controls say.
      if (padDb > 0) say('padNote', 'Not applied: Rebuild has stopped, so the video is playing its own sound. See Audio path below.', 'bad');
      if (FEED_NAMES[settings.crossfeed]) say('feedNote', 'Not applied: Rebuild has stopped. See Audio path below.', 'bad');
      if (beefHz(settings.beef)) say('beefNote', 'Not applied: Rebuild has stopped. See Audio path below.', 'bad');
    }
    else if (figures.state === 'standing by') note = 'Nothing to process, so the video plays its own sound.';
  } else {
    rows.push(['Path', PATH_NAMES[active]]);
  }
  // The buffer is shown on every path: how far ahead of the playhead is downloaded.
  if (typeof status.buffer === 'number') rows.push(['Buffer ahead', status.buffer.toFixed(1) + ' s']);
  if (status.path && status.path !== chosen) {
    note = 'This tab is still on ' + PATH_NAMES[status.path] + '. Reload it to switch to ' + PATH_NAMES[chosen] + '.';
    tone = 'bad';
  }
  showStats('pathStats', rows);
  say('pathNote', note, tone);
}

// Plain facts about the audio engine, for when something here has no effect.
function showEngineStatus(status) {
  const wanted = padDb > 0 || !!FEED_NAMES[settings.crossfeed] || !!beefHz(settings.beef) || !!TUBE_NAMES[settings.tube];
  if (status.padDeaf) {
    // Replace the per-control notes: none of them can be true here.
    for (const id of ['padNote', 'feedNote', 'tubeNote', 'beefNote', 'guardNote']) say(id, '');
    say('engineNote', 'No effect in this browser. It plays the video itself and passes no audio to extensions ' +
      '(a known Safari limitation with streamed video), so gain, tube, crossfeed, B-Mode and clip guard cannot ' +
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
  padRange.disabled = status.padCan === false || !!settings.unity;
  if (settings.unity) {
    say('padNote', status.padOn
      ? 'Purist is on: no gain is added. Reload the tab to return to the untouched audio path.'
      : 'Purist is on: no gain is added.');
    return;
  }
  if (status.padCan === false) {
    say('padNote', "This browser has no audio engine to do this with.");
  } else if (padDb > 0 && status.padState === 'suspended') {
    say('padNote', 'The browser is holding the audio. Click the video once to start it.', 'bad');
  } else if (padDb > 0 && !status.padOn) {
    say('padNote', 'Click the video once to start it. Browsers hold new audio processing until you touch the page.', 'bad');
  } else if (padDb > 0 && status.guard && status.guardDb >= 0.5) {
    // Raising the level and holding the peaks down pull against each other.
    // Say so, or the slider looks as though it does nothing.
    say('padNote', '+' + padDb + ' dB asked for, but clip guard is taking ' + status.guardDb.toFixed(1) +
      ' dB of it back right now. This video is already close to full level, so there is little room to get ' +
      'louder without clipping. For the full boost, clipping included, turn clip guard off.', 'bad');
  } else if (padDb > 0 && status.guardMode === 'cap' && typeof status.padApplied === 'number' && status.padApplied < padDb - 0.05) {
    say('padNote', '+' + status.padApplied.toFixed(1) + ' dB of the +' + padDb + ' asked for is applied: that is all the room there is under ' +
      'full level at this volume. Lower the video\'s volume slider to make more, or change Clip guard below.');
  } else if (padDb > 0 && status.guardMode === 'cap') {
    say('padNote', 'Playing +' + padDb + ' dB, all of it under full level.');
  } else if (padDb !== 0) {
    say('padNote', ''); // the reading above says where the level is
  } else if (status.padOn) {
    say('padNote', 'Back at 0 dB. Reload the tab to return to the untouched audio path.');
  } else {
    say('padNote', '');
  }
}

/* ------------------------------ panel layout ------------------------------ */

// Every section folds away to one line. Which are open, which are hidden
// altogether, and whether help text shows are remembered between openings.
const LAYOUT_KEY = 'mg-layout-2';
const layout = { open: ['attenuation'], hidden: [], help: false };
try {
  const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null');
  if (saved && Array.isArray(saved.open) && Array.isArray(saved.hidden)) Object.assign(layout, saved);
} catch (_) { /* first run, or storage unavailable */ }
// Codec always opens folded to its one line (codec and rate); a click shows the choices.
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
    section.hidden = layout.hidden.includes(key) || (key === 'tone' && !!settings.unity); // Purist hides Tone
    const box = document.querySelector('[data-show="' + key + '"]');
    if (box) box.checked = !section.hidden;
  }
  const count = layout.hidden.length;
  el('peek-customize').textContent = count ? count + ' hidden' : '';
  // Speed lives in Customize unless the user brings it out into the main panel.
  const out = !!layout.speedOut;
  el(out ? 'speedMain' : 'speedCustom').append(el('speedBlock'));
  el('speedSection').hidden = !out;
  el('speedOut').setAttribute('aria-checked', String(out));
}
el('speedOut').addEventListener('click', () => {
  layout.speedOut = !layout.speedOut;
  saveLayout();
  applyLayout();
});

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

// Purist is the "leave it alone" setting, and the panel follows suit: every
// section folds away to its one-line summary. Turning Purist off puts the
// sections back the way the user had them. A section can still be opened by
// hand while Purist is on; that just isn't remembered.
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

// The toolbar icon says what BAE is doing: green for Purist, blue while
// something is changing the sound, the usual colours otherwise. background.js
// keeps it right between openings; this paints it at once, and adds padded
// bits, which belongs to this tab alone.
const iconPaths = name => (name === 'default'
  ? { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png' }
  : { 16: 'icons/state-' + name + '-16.png', 32: 'icons/state-' + name + '-32.png', 48: 'icons/state-' + name + '-48.png' });
function iconState(pad) {
  if (settings.unity) return 'green';
  return settings.trueVolume || FEED_NAMES[settings.crossfeed] || beefHz(settings.beef) || pad > 0 || (settings.convOn && settings.irName) || TUBE_NAMES[settings.tube] ? 'blue' : 'default';
}
let painted = '';
let tabPainted = false;
function paintIcon() {
  document.body.classList.toggle('icon-blue', !settings.unity); // the Purist card: blue, or green under Purist
  const action = api.action || api.browserAction;
  if (!action || typeof action.setIcon !== 'function') return;
  const everywhere = iconState(0);
  const here = iconState(padDb);
  const key = everywhere + '/' + here + '/' + tabId;
  if (key === painted) return;
  painted = key;
  try {
    Promise.resolve(action.setIcon({ path: iconPaths(everywhere) })).catch(() => {});
    if (typeof tabId === 'number' && (here !== everywhere || tabPainted)) {
      tabPainted = true;
      Promise.resolve(action.setIcon({ tabId, path: iconPaths(here) })).catch(() => {});
    }
  } catch (_) { /* the icon keeps its last colour */ }
}

// The one-line summary each section shows while folded.
function updatePeeks() {
  paintIcon();
  const text = id => (el(id).firstChild ? el(id).firstChild.textContent : el(id).textContent).trim();
  const speed = Number(settings.speed) || 1;
  const db = text('db');
  el('peek-attenuation').textContent = settings.unity ? '0 dB · purist'
    : (db === '…' || db === '–' ? '' : db + ' · ') + (settings.trueVolume ? 'bypassed' : 'off');
  el('peek-tone').textContent = settings.unity ? 'off · purist'
    : [beefHz(settings.beef) ? 'B-Mode' : '', TUBE_NAMES[settings.tube] || '', FEED_NAMES[settings.crossfeed] ? 'crossfeed' : '',
      ].filter(Boolean).join(' · ');
  const device = outputSelect.options[outputSelect.selectedIndex];
  el('peek-output').textContent = [settings.audioPath !== 'tap' && PATH_NAMES[settings.audioPath], device && device.textContent].filter(Boolean).join(' · ');
  el('peek-speed').textContent = times(speed) + (speed !== 1 && !settings.pitchCorrection ? ' pitch free' : '');
}

/* ------------------------------- plumbing ------------------------------- */

function blank(message, tone) {
  clearMeter();
  el('audio').textContent = '–';
  el('video').textContent = '–';
  el('peek-codec').textContent = 'Not playing';
  showDb('–');
  say('codec', message, tone); // the Codec section is the one that's open, so the reason shows there too
  say('speedNote', '');
  say('padNote', '');
  say('feedNote', '');
  say('beefNote', '');
  say('guardNote', '');
  say('engineNote', '');
  say('pathNote', '');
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
  site = status.site || 'youtube';
  if (reply.host) host = reply.host;
  el('lyteNote').hidden = !status.lyte;
  lytePicks = status.lyte ? { audio: status.lyteAudio || 'auto', video: status.lyteVideo || 'auto' } : { audio: 'auto', video: 'auto' };
  showCodec(status);
  showAttenuation(status);
  showSpeedStatus(status);
  showPadStatus(status);
  showFeedStatus(status);
  showBeefStatus(status);
  showGuardStatus(status);
  showTubeStatus(status);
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
  if (key === 'convOn') {
    if (settings.convOn) delete layout.folded.conv;
    else if (!el('menu-conv').hidden) layout.folded.conv = false; // switched off: stays open
  }
  if (key === 'unity') settings.unityAt = Date.now(); // shared with Lyte: the newest switch wins
  showSwitches();
  try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
  render(await ask({ type: 'yta-apply', settings }));
}

for (const button of switches) {
  button.addEventListener('click', () => toggle(button.dataset.key));
}

// Sliders and menus that are plain settings (custom crossfeed, convolution):
// each names its setting in data-set, and is saved as it moves.
const knobs = Array.from(document.querySelectorAll('[data-set]'));
const knobText = input => input.hasAttribute('data-ohms') ? OHMS[input.value] : (input.hasAttribute('data-minus') ? MINUS : '') +
  String(input.value).replace('-', MINUS) + (input.dataset.unit || '');
function showKnobs() {
  for (const input of knobs) {
    input.value = settings[input.dataset.set];
    if (input.type === 'range') input.nextElementSibling.textContent = knobText(input);
  }
}
let knobSave = null;
for (const input of knobs) {
  input.addEventListener(input.type === 'range' ? 'input' : 'change', () => {
    settings[input.dataset.set] = String(input.value);
    if (input.type === 'range') input.nextElementSibling.textContent = knobText(input);
    if (input.dataset.set === 'tubeDrive' || input.dataset.set === 'tubeMix') drawTubeGraph();
    if (/^feed(Db|Hz|Us)$/.test(input.dataset.set) && settings.feedName !== 'custom') { // a preset, moved: now Custom
      settings.feedName = 'custom';
      if (FEED_NAMES[settings.crossfeed]) settings.crossfeed = 'custom';
    }
    if (input.dataset.set.startsWith('feed')) showFeed();
    if (knobSave) return; // a dragged slider saves at most once a frame
    knobSave = requestAnimationFrame(async () => {
      knobSave = null;
      try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
      render(await ask({ type: 'yta-apply', settings }));
    });
  });
}

// Convolution. The file is picked in a small window of its own (ir.html):
// some browsers close a toolbar popup the moment a file picker opens.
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
  else if (settings.unity) say('convNote', 'Purist is on: convolution is off.');
  else if (status.padCan === false) say('convNote', 'This browser has no audio engine to do this with.');
  else if (!status.padOn) say('convNote', 'Click the video once to start it. Browsers hold new audio processing until you touch the page.', 'bad');
  else if (!status.convReady) say('convNote', status.padError && /impulse|convolution/.test(status.padError) ? "Couldn't use this file: " + status.padError : 'Getting the response ready...');
  else say('convNote', 'Convolution is on.', 'good');
}

// Tube: a measured 300B curve (tube.js). The note says what it adds: the 2nd
// and 3rd harmonic of a full-level tone at the drive and mix set, and the odd
// harmonics against the even ones, worked out from the same curve page.js uses.
const TUBE_NAMES = { '300b': '300B', 845: '845', '6sn7': '6SN7', '12au7': '12AU7', tape: 'Tape', vinyl: 'Vinyl', custom: 'Custom' };
// The curve for a model: from tube.js, or for Custom built from the five levels (harmonics.js).
let customCurve = { key: '', points: null };
function curveFor(name) {
  if (name !== 'custom') return TUBE_CURVES[name];
  const levels = parseHarmonics(settings.tubeCustom) || parseHarmonics(DEFAULTS.tubeCustom);
  const phases = parsePhases(settings.tubePhase);
  const key = levels.join(',') + '|' + phases.join(',');
  if (customCurve.key !== key) customCurve = { key, points: harmonicsCurve(levels, TUBE_SPAN, phases) };
  return customCurve.points;
}
// Custom adds up to 10 dB to each harmonic of the model it started from, in phase or flipped.
const CUSTOM_RANGE_DB = 10;
// A model's 2nd to 6th harmonic at a full swing: level in dB, and phase against
// harmonics.js's signs (1 or -1), from its curve's Chebyshev coefficients. The
// tubes don't all match those signs (a triode's 2nd comes out the other way up),
// so Custom keeps the model's own phases: 0 on every bar is the model exactly.
let baseModel = { name: '', levels: null, phases: null };
function customModel() {
  const name = TUBE_CURVES[settings.tubeBase] ? settings.tubeBase : DEFAULTS.tubeBase;
  if (baseModel.name === name) return baseModel;
  const points = TUBE_CURVES[name], last = points.length - 1, N = 2048;
  const at = x => { const p = (x / TUBE_SPAN + 1) / 2 * last, i = Math.min(last - 1, Math.floor(p)); return points[i] + (points[i + 1] - points[i]) * (p - i); };
  const co = [0, 0, 0, 0, 0, 0, 0];
  for (let n = 0; n <= N; n++) { // integral over t of y(cos t) cos(k t), trapezoid rule
    const t = Math.PI * n / N, y = at(Math.cos(t)) * (n === 0 || n === N ? 0.5 : 1);
    for (let k = 1; k <= 6; k++) co[k] += y * Math.cos(k * t);
  }
  const levels = [], phases = [];
  for (let k = 2; k <= 6; k++) {
    levels.push(Math.round(20 * Math.log10(Math.max(Math.abs(co[k]), 1e-9) / co[1])));
    phases.push(Math.sign(co[k]) === HARMONIC_SIGNS[k - 2] ? 1 : -1);
  }
  baseModel = { name, levels, phases };
  return baseModel;
}
const customBase = () => customModel().levels;
function tubeHarmonics(name = settings.tubeName, driveDb = Number(settings.tubeDrive), mixPct = Number(settings.tubeMix)) { // [H2..H6] in dB below the tone
  const points = curveFor(name);
  const mix = mixPct / 100;
  const drive = Math.pow(10, driveDb / 20);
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
// Bars for the 2nd to 6th harmonic at full level: even ones green (warm), odd
// amber (edgier). They move with the model, drive and mix. For Custom they are
// the user's own levels, before drive and mix, and drag up and down.
const customBars = () => settings.tubeName === 'custom';
function drawTubeGraph() {
  const custom = customBars();
  el('tubeGraph').classList.toggle('custom', custom);
  if (custom) return drawCustomGraph();
  const h = tubeHarmonics();
  const TOP = 0, BOT = -110, X0 = 34, W = 260, Y0 = 8, H = 112;
  const y = db => Y0 + (TOP - Math.max(BOT, Math.min(TOP, db))) / (TOP - BOT) * H;
  let svg = '';
  for (let db = -20; db >= BOT; db -= 30) {
    svg += '<line class="grid" x1="' + X0 + '" x2="' + (X0 + W) + '" y1="' + y(db) + '" y2="' + y(db) + '"/>' +
      '<text x="' + (X0 - 6) + '" y="' + (y(db) + 4) + '" text-anchor="end">' + String(db).replace('-', MINUS) + '</text>';
  }
  const slot = W / h.length;
  h.forEach((db, i) => {
    const x = X0 + i * slot + slot * 0.2, w = slot * 0.6, top = y(db);
    svg += '<rect class="' + (i % 2 ? 'odd' : 'even') + '" x="' + x.toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + w.toFixed(1) +
      '" height="' + (y(BOT) - top).toFixed(1) + '" rx="3"/>' +
      '<text class="val" x="' + (x + w / 2).toFixed(1) + '" y="' + (top - 4).toFixed(1) + '" text-anchor="middle">' +
      (db <= BOT ? '' : MINUS + Math.round(-db)) + '</text>' +
      '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (Y0 + H + 16) + '" text-anchor="middle">' + ['2nd', '3rd', '4th', '5th', '6th'][i] + '</text>';
  });
  el('tubeGraph').innerHTML = svg;
}
// Custom, signed: the centre line is the model it started from, as it is. A bar
// up to +10 adds that many dB to the harmonic; a bar down to -10 adds as many dB
// with the harmonic's phase flipped.
const CG = { X0: 34, W: 246, Y0: 8, H: 112 };
const customValues = () => { // -10..10 per bar: the sign is the phase, the size the dB added
  const base = customBase();
  const levels = parseHarmonics(settings.tubeCustom) || base;
  const phases = parsePhases(settings.tubePhase);
  const own = customModel().phases;
  return levels.map((db, i) => phases[i] * own[i] * Math.max(0, Math.min(CUSTOM_RANGE_DB, db - base[i])));
};
function drawCustomGraph() {
  const { X0, W, Y0, H } = CG;
  const mid = Y0 + H / 2, half = H / 2;
  const at = v => mid - v / CUSTOM_RANGE_DB * half;
  let svg = '';
  for (const [v, label] of [[10, '+10'], [5, '+5'], [0, '0'], [-5, MINUS + '5'], [-10, MINUS + '10']]) {
    svg += '<line class="grid"' + (v === 0 ? ' style="stroke: var(--soft)"' : '') + ' x1="' + X0 + '" x2="' + (X0 + W) + '" y1="' + at(v) + '" y2="' + at(v) + '"/>' +
      '<text x="' + (X0 - 6) + '" y="' + (at(v) + 4) + '" text-anchor="end">' + label + '</text>';
  }
  const side = (y, label) => '<text transform="translate(' + (X0 + W + 12) + ' ' + y + ') rotate(-90)" text-anchor="middle">' + label + '</text>';
  svg += side(Y0 + H / 4, 'in phase') + side(Y0 + H * 3 / 4, 'flipped');
  const values = customValues();
  const slot = W / values.length;
  values.forEach((v, i) => {
    const x = X0 + i * slot + slot * 0.2, w = slot * 0.6;
    const top = Math.min(at(v), mid), height = Math.max(1, Math.abs(at(v) - mid));
    const trim = Math.round(v);
    svg += '<rect class="' + (i % 2 ? 'odd' : 'even') + '" x="' + x.toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + height.toFixed(1) + '" rx="3"/>' +
      '<text class="val" x="' + (x + w / 2).toFixed(1) + '" y="' + (v >= 0 ? top - 4 : top + height + 12).toFixed(1) + '" text-anchor="middle">' +
      (trim > 0 ? '+' : trim < 0 ? MINUS : '') + Math.abs(trim) + '</text>' +
      '<text x="' + (X0 + i * slot + slot / 2).toFixed(1) + '" y="' + (Y0 + H + 22) + '" text-anchor="middle">' + ['2nd', '3rd', '4th', '5th', '6th'][i] + '</text>';
  });
  el('tubeGraph').innerHTML = svg;
}
// Drag a bar (or click above or below the centre) to set that harmonic.
let barDrag = -1;
let barSave = null;
function dragBar(event) {
  const { X0, W, Y0, H } = CG;
  const box = el('tubeGraph').getBoundingClientRect();
  const vx = (event.clientX - box.left) / box.width * 300, vy = (event.clientY - box.top) / box.height * 150;
  if (barDrag < 0) barDrag = Math.max(0, Math.min(4, Math.floor((vx - X0) / (W / 5))));
  const v = Math.round(Math.max(-1, Math.min(1, (Y0 + H / 2 - vy) / (H / 2))) * CUSTOM_RANGE_DB);
  const base = customBase();
  const levels = parseHarmonics(settings.tubeCustom) || base.slice();
  const phases = parsePhases(settings.tubePhase);
  phases[barDrag] = (v < 0 ? -1 : 1) * customModel().phases[barDrag]; // flipped against the model's own phase
  levels[barDrag] = base[barDrag] + Math.abs(v);
  const levelText = levels.join(','), phaseText = phases.join(',');
  if (levelText === settings.tubeCustom && phaseText === settings.tubePhase) return;
  settings.tubeCustom = levelText;
  settings.tubePhase = phaseText;
  drawTubeGraph();
  if (barSave) return; // saved at most once a frame while dragging
  barSave = requestAnimationFrame(() => { barSave = null; saveTone(); });
}
el('tubeGraph').addEventListener('pointerdown', event => {
  if (!customBars()) return;
  barDrag = -1;
  el('tubeGraph').setPointerCapture(event.pointerId);
  dragBar(event);
});
el('tubeGraph').addEventListener('pointermove', event => { if (barDrag >= 0) dragBar(event); });
el('tubeGraph').addEventListener('pointerup', () => { barDrag = -1; });
function showTubeStatus(status) {
  if (!el('menu-tube').hidden) drawTubeGraph();
  const on = !!TUBE_NAMES[settings.tube];
  if (!on) say('tubeNote', '');
  else if (settings.unity) say('tubeNote', 'Purist is on: harmonics are off.');
  else if (status.padCan === false) say('tubeNote', 'This browser has no audio engine to do this with.');
  else if (!status.padOn) say('tubeNote', 'Click the video once to start it. Browsers hold new audio processing until you touch the page.', 'bad');
  else if (!status.tubeReady) say('tubeNote', status.padError && /tube/.test(status.padError) ? "Couldn't start the tube: " + status.padError : 'Getting the tube ready...');
  else {
    const h = tubeHarmonics();
    const power = list => list.reduce((sum, db) => sum + Math.pow(10, db / 10), 0);
    const oddDb = 10 * Math.log10(power([h[1], h[3]]) / power([h[0], h[2], h[4]]));
    const dbText = db => { const r = Math.round(db); return (r < 0 ? MINUS : r > 0 ? '+' : '') + Math.abs(r) + ' dB'; };
    const drive = Number(settings.tubeDrive);
    say('tubeNote', 'At full level: 2nd harmonic ' + dbText(h[0]) + ', 3rd ' + dbText(h[1]) + ', odd vs even ' + dbText(oddDb) +
      (drive ? '. Peaks above ' + MINUS + drive + ' dB swing the grid past 0 V.' : '.'), 'good');
  }
}

/* ------------------------- the signal path's wire ------------------------- */

// The wire runs from the first bubble on the path to the last, through the centre
// of each (21 px down every card: see the bubble's CSS), in stretches that take the
// colour of the bubble they leave. Stages hidden (Tone under Purist) drop out.
// Redrawn whenever the path changes size and whenever a setting changes.
const signalPath = document.querySelector('.path');
function bubbleColour(stage) { // a CSS colour, or '' for a bubble that isn't lit
  const purist = !!settings.unity;
  if (stage.classList.contains('item')) return stage.classList.contains('on') ? 'var(--calm)' : '';
  if (stage.dataset.group === 'attenuation') return purist || settings.trueVolume ? 'var(--live)' : 'var(--calm)';
  return purist ? 'var(--live)' : 'var(--calm)'; // Source and Output are always lit: blue, or green under Purist
}
function drawWire() {
  const top = signalPath.getBoundingClientRect().top;
  // (Cards inside a folded section keep their size in Chrome, just unpainted: skip those too.)
  const stages = Array.from(signalPath.querySelectorAll('.stage, .item'))
    .filter(stage => stage.offsetParent && !stage.parentElement.closest('details:not([open])'));
  const centres = stages.map(stage => stage.getBoundingClientRect().top - top + 21);
  const wires = Array.from(signalPath.querySelectorAll(':scope > .wire'));
  while (wires.length < stages.length - 1) {
    const wire = document.createElement('i');
    wire.className = 'wire';
    signalPath.prepend(wire);
    wires.push(wire);
  }
  // The signal's colour flows down the path: a lit stage sets it (blue processed,
  // green untouched); a stage that is off passes it through, its button ringed in
  // it but left hollow, so the wire keeps the colour of what is actually arriving.
  let signal = '';
  const after = stages.map(stage => {
    const own = bubbleColour(stage);
    stage.classList.toggle('lit', !!own);
    stage.classList.toggle('through', !own && !!signal);
    stage.style.setProperty('--lit', own || signal || 'var(--groove)');
    if (own) signal = own;
    return signal;
  });
  wires.forEach((wire, i) => {
    const shown = i < stages.length - 1;
    wire.hidden = !shown;
    if (!shown) return;
    const colour = after[i];
    wire.style.top = centres[i] + 'px';
    wire.style.height = (centres[i + 1] - centres[i]) + 'px';
    wire.style.background = colour || '';
    wire.style.color = colour || '';
    wire.classList.toggle('lit', !!colour);
  });
}
if (typeof ResizeObserver === 'function') new ResizeObserver(drawWire).observe(signalPath);

/* ------------------------- tone: the effect switches ------------------------- */

// Each effect has a switch on its left; switched on, its settings open under it.
// Switched off, an effect keeps its settings (tubeName, feedName, beefHz) for next time.
const tubePick = el('tubeName');
const ITEMS = {
  beef: { on: () => !!beefHz(settings.beef), sub: () => beefName(settings.beef), menu: 'beefBox' },
  tube: { on: () => !!TUBE_NAMES[settings.tube], menu: 'menu-tube',
    sub: () => TUBE_NAMES[settings.tubeName] + (Number(settings.tubeDrive) ? ' · drive +' + settings.tubeDrive + ' dB' : '') },
  feed: { on: () => !!FEED_NAMES[settings.crossfeed], sub: () => settings.feedName, menu: 'menu-feed' }
};
function showItems() {
  for (const [key, item] of Object.entries(ITEMS)) {
    const on = item.on();
    document.querySelector('[data-item="' + key + '"]').setAttribute('aria-checked', String(on));
    el('item-' + key).classList.toggle('on', on); // its bubble on the path glows
    el('sub-' + key).textContent = on ? item.sub() : '';
    el(item.menu).hidden = !cardOpen(key, on);
  }
  if (!el('menu-tube').hidden) drawTubeGraph();
  el('menu-conv').hidden = !cardOpen('conv', !!settings.convOn);
  el('item-conv').classList.toggle('on', !!settings.convOn);
  el('sub-conv').textContent = settings.convOn ? settings.irName : '';
  // Tone lists its effects in sound path order (set in Customize). Convolution
  // lives in Customize until it is switched on, then takes its place in Tone.
  el('convAway').hidden = !settings.convOn;
  // Moved only when out of place: moving a card closes a dropdown open in it.
  if (!settings.convOn && el('item-conv').parentNode !== el('convHome')) el('convHome').append(el('item-conv'));
  const tone = el('toneItems');
  const want = orderList().map(stage => el('item-' + stage)).filter(item => item && (item.id !== 'item-conv' || settings.convOn));
  const have = [...tone.children].filter(child => child.classList.contains('item'));
  if (want.some((item, i) => have[i] !== item)) for (const item of want) tone.append(item);
  drawWire();
  if (tubePick.value !== settings.tubeName) tubePick.value = settings.tubeName;
  if (!el('menu-feed').hidden) drawFeedStage(); // blue on, grey off
}
// A card opens when its effect is switched on and closes when it is switched off;
// in between, clicking its name folds or unfolds it without touching the effect.
// Only the round button switches the effect (or the keyboard, on the focused row).
const cardOpen = (key, on) => (key in layout.folded ? !layout.folded[key] : on);
document.addEventListener('click', event => {
  const row = event.target.closest('.path .switch.lead');
  if (!row || event.target.closest('.bubble') || event.detail === 0) return; // the button, or a key press: on/off as usual
  event.stopImmediatePropagation();
  event.preventDefault();
  const key = row.dataset.item || 'conv';
  layout.folded[key] = !el(key === 'conv' ? 'menu-conv' : ITEMS[key].menu).hidden;
  saveLayout();
  showItems();
}, true);
async function saveTone() {
  showItems();
  try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
  render(await ask({ type: 'yta-apply', settings }));
}
async function switchItem(key) {
  const on = !ITEMS[key].on();
  // Switching on opens the card; switching off leaves it as it is, so it never folds under the click.
  if (on) delete layout.folded[key];
  else if (!el(ITEMS[key].menu).hidden) layout.folded[key] = false;
  if (key === 'beef') {
    if (on) setBeef(Number(settings.beefHz) || 20, beefDb(), true); // also switches Purist off, as any B-Mode change does
    else { settings.beef = 'off'; drawBeef(); saveBeef(); }
  } else if (key === 'tube') {
    settings.tube = on ? settings.tubeName : 'off';
    saveTone();
  } else if (key === 'feed') {
    settings.crossfeed = on ? settings.feedName : 'off';
    saveTone();
  }
  showItems();
}
for (const button of document.querySelectorAll('[data-item]')) {
  button.addEventListener('click', () => switchItem(button.dataset.item));
}
tubePick.addEventListener('change', () => {
  // Custom starts from the model before it, as that model sounds at a full swing.
  if (tubePick.value === 'custom' && settings.tubeName !== 'custom') {
    settings.tubeBase = settings.tubeName;
    settings.tubeCustom = customBase().join(',');
    settings.tubePhase = customModel().phases.join(',');
  }
  settings.tubeName = tubePick.value;
  if (TUBE_NAMES[settings.tube]) settings.tube = settings.tubeName;
  drawTubeGraph();
  saveTone();
});

// Sound path: the order BAE's effects run in, any the user likes. Clip guard
// anywhere but last is allowed, with a warning: what follows it can clip.
const STAGE_NAMES = { beef: 'B-Mode', tube: 'Harmonics', feed: 'Crossfeed', conv: 'Convolution', pad: 'Gain', guard: 'Clip guard' };
const STAGES = Object.keys(STAGE_NAMES);
const orderList = () => {
  const list = String(settings.order).split(',');
  return list.length === STAGES.length && STAGES.every(stage => list.includes(stage)) ? list : STAGES.slice();
};
async function saveOrder(list) {
  settings.order = list.join(',');
  showOrder();
  try { await api.storage.local.set(settings); } catch (_) { /* keep going */ }
  render(await ask({ type: 'yta-apply', settings }));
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
  el('orderWarn').textContent = after.length ? '⚠ Clip guard isn\'t last: ' + after.join(', ') + ' can push the sound past full level and clip.' : '';
}
el('orderReset').addEventListener('click', () => saveOrder(STAGES.slice()));

// The response is picked in ir.html; keep this popup's copy of its name (and
// the switch, which Remove turns off) current, so a save from here doesn't undo it.
api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(changes.irName || changes.irInfo)) return;
  for (const key of ['irName', 'irInfo', 'convOn']) if (changes[key]) settings[key] = changes[key].newValue === undefined ? DEFAULTS[key] : changes[key].newValue;
  showSwitches();
  showConvStatus({});
});

// Sites beyond YouTube and Spotify need the user's OK. On a site that isn't
// on yet, the popup shows only a button that asks the browser for it; the
// background script then loads BAE there and reloads the tab.
async function siteAllowed(tab) {
  if (!tab || !/^https?:/.test(tab.url || '')) return true; // nothing to ask for here
  const url = new URL(tab.url);
  const origins = [url.origin + '/*'];
  if (/(^|\.)bandcamp\.com$/.test(url.hostname)) origins.push('https://*.bcbits.com/*'); // where its audio streams from (cors.json)
  try { if (await api.permissions.contains({ origins })) return true; } catch (_) { return true; }
  el('host').textContent = url.hostname;
  el('access').hidden = false;
  document.body.classList.add('locked');
  el('allow').addEventListener('click', async () => {
    try { if (await api.permissions.request({ origins })) window.close(); } catch (_) { /* declined */ }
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
  if (!(await siteAllowed(tab))) return;
  try { Object.assign(settings, await api.storage.local.get({ ...DEFAULTS, bypassFull: false })); } catch (_) { /* defaults */ }
  if (!TUBE_NAMES[settings.tube]) settings.tube = 'off'; // 4.1 test builds had two 300B choices
  if (TUBE_NAMES[settings.tube]) settings.tubeName = settings.tube;
  if (!TUBE_NAMES[settings.tubeName]) settings.tubeName = DEFAULTS.tubeName;
  if (!(Number(settings.tubeDrive) <= 5)) settings.tubeDrive = '5'; // Drive used to go to +24 dB
  if (FEED_NAMES[settings.crossfeed]) settings.feedName = settings.crossfeed;
  if (!FEED_NAMES[settings.feedName]) settings.feedName = DEFAULTS.feedName;
  // The same one-time 3.6 change bridge.js makes: Bypass attenuation now plays at
  // full level, so it starts off for anyone who had the old, slider-following one on.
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
