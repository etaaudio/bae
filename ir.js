// SPDX-License-Identifier: MPL-2.0
// BAE. Copyright (C) 2026 ETA Audio LLC.
// ir.js: picks, checks and saves the impulse response that page.js convolves
// with. A window of its own, because some browsers close a toolbar popup the
// moment a file picker opens.
const api = globalThis.browser || globalThis.chrome;
const MAX_SECONDS = 10;
const MAX_BYTES = 16 * 1024 * 1024;
const el = id => document.getElementById(id);
const say = (text, tone) => { el('note').textContent = text; el('note').className = tone || ''; };

async function showCurrent() {
  const { irName = '', irInfo = '' } = await api.storage.local.get({ irName: '', irInfo: '' });
  el('current').textContent = irName ? 'In use: ' + irName + ' (' + irInfo + ')' : 'None loaded yet.';
  el('remove').hidden = !irName;
}

// The rate the file was made at (a decoded copy is resampled to the engine's).
function wavRate(bytes) {
  const b = new Uint8Array(bytes);
  const tag = (o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  if (b.length < 28 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return 0;
  for (let o = 12; o + 16 <= b.length; ) { // walk the chunks to 'fmt '
    const size = b[o + 4] | (b[o + 5] << 8) | (b[o + 6] << 16) | (b[o + 7] << 24);
    if (tag(o) === 'fmt ') return (b[o + 12] | (b[o + 13] << 8) | (b[o + 14] << 16) | (b[o + 15] << 24)) >>> 0;
    o += 8 + size + (size & 1);
  }
  return 0;
}

el('file').addEventListener('change', async () => {
  const file = el('file').files[0];
  if (!file) return;
  if (file.size > MAX_BYTES) return say('That file is over 16 MB. Use a shorter response.', 'bad');
  say('Reading...');
  try {
    const bytes = await file.arrayBuffer();
    const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.slice(0));
    if (audio.numberOfChannels > 2) return say('That file has ' + audio.numberOfChannels + ' channels. Use a mono or stereo response.', 'bad');
    if (audio.duration > MAX_SECONDS) return say('That response is ' + audio.duration.toFixed(1) + ' s long. Use one of 10 seconds or less.', 'bad');
    const rate = wavRate(bytes) || audio.sampleRate;
    const frames = Math.round(audio.duration * rate);
    const info = (audio.numberOfChannels === 1 ? 'mono' : 'stereo') + ' · ' + (rate / 1000) + ' kHz · ' +
      frames.toLocaleString('en') + ' samples (' + audio.duration.toFixed(2) + ' s)';
    const b = new Uint8Array(bytes);
    let text = '';
    for (let i = 0; i < b.length; i += 8192) text += String.fromCharCode(...b.subarray(i, i + 8192));
    await api.storage.local.set({ irData: btoa(text), irName: file.name, irInfo: info }); // convolution stays as it was: the popup's switch turns it on
    say('Loaded. Switch Convolution on in BAE to hear it. You can close this window.', 'good');
    showCurrent();
  } catch (_) {
    say("Couldn't read that file as audio. Use a WAV.", 'bad');
  }
});

el('remove').addEventListener('click', async () => {
  await api.storage.local.remove(['irData', 'irName', 'irInfo']);
  await api.storage.local.set({ convOn: false });
  say('Removed.');
  showCurrent();
});

showCurrent();
