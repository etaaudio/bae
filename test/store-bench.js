// Memory check for the rebuild path's frame store, outside a browser.
// Runs page.js's real rebuild-path code (the "rebuild: reading the stream" section and the helpers
// it needs) against stand-in MediaSource / SourceBuffer objects, feeding it a real fragmented-MP4 AAC
// stream: a 60-minute video, then 3 autoplayed 10-minute videos, each on a new MediaSource. The
// stand-in player buffers 90 s ahead and removes media more than 30 s behind the playhead. It runs
// twice: with a plain SourceBuffer, and with a ManagedSourceBuffer that also evicts mid-append.
//
// Run:  node --expose-gc test/store-bench.js page.js [stream.mp4]
// Compare with 5.0:  git show v5.0:page.js > /tmp/page-5.0.js && node --expose-gc test/store-bench.js /tmp/page-5.0.js
//
// Without a stream it makes one with ffmpeg (128 kbps AAC, 10 s fragments, about 1 minute) and keeps
// it in the system temp folder for next time. It measures memory and correctness only: no decoding,
// no Web Audio, and not Safari, so it does not replace docs/PERFORMANCE.md.
// Exits non-zero if a page.js with keepBuffered leaves a hole where the decoder needs audio, holds
// more than the player beyond the Goals tolerance, or keeps audio after its videos have ended.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { performance } = require('perf_hooks');

const [pagePath, streamArg] = process.argv.slice(2);
if (!pagePath || typeof global.gc !== 'function') {
  console.error('usage: node --expose-gc test/store-bench.js page.js [stream.mp4]');
  process.exit(2);
}
const VIDEOS = 4, FIRST_MIN = 60, LATER_MIN = 10;
const AHEAD = 90, BEHIND = 30, NEED = 12; // player: 90 s ahead, removes > 30 s behind; decoder reads 12 s ahead

// ---- the stream ----
const streamPath = streamArg || path.join(os.tmpdir(), 'bae-store-bench-60min.mp4');
if (!fs.existsSync(streamPath)) {
  console.log('making a 60-minute AAC test stream with ffmpeg (about a minute)...');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=3600:c=pink:r=48000:a=0.2',
    '-ac', '2', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+frag_keyframe+empty_moov+default_base_moof',
    '-frag_duration', '10000000', streamPath], { stdio: 'inherit' });
}
const file = fs.readFileSync(streamPath);
const u32 = (b, o) => b.readUInt32BE(o);
const find = (b, from, to, name) => {
  for (let o = from; o + 8 <= to;) { const size = u32(b, o); if (b.toString('latin1', o + 4, o + 8) === name) return { o, size }; o += size; }
  return null;
};
const boxes = [];
for (let o = 0; o + 8 <= file.length;) { const size = u32(file, o); boxes.push({ name: file.toString('latin1', o + 4, o + 8), o, size }); o += size; }
const moov = boxes.find(b => b.name === 'moov');
const init = file.subarray(0, moov.o + moov.size);
const timescale = (() => {
  const trak = find(file, moov.o + 8, moov.o + moov.size, 'trak');
  const mdia = find(file, trak.o + 8, trak.o + trak.size, 'mdia');
  const mdhd = find(file, mdia.o + 8, mdia.o + mdia.size, 'mdhd');
  return u32(file, mdhd.o + (file[mdhd.o + 8] === 1 ? 28 : 20));
})();
const frags = [];
for (let i = 0; i < boxes.length; i++) {
  if (boxes[i].name !== 'moof') continue;
  const moof = boxes[i], mdat = boxes[i + 1];
  const traf = find(file, moof.o + 8, moof.o + moof.size, 'traf');
  const tfdt = find(file, traf.o + 8, traf.o + traf.size, 'tfdt');
  const t = (file[tfdt.o + 8] === 1 ? Number(file.readBigUInt64BE(tfdt.o + 12)) : u32(file, tfdt.o + 12)) / timescale;
  frags.push({ bytes: file.subarray(moof.o, mdat.o + mdat.size), t });
}
frags.forEach((f, i) => { f.end = i + 1 < frags.length ? frags[i + 1].t : f.t + 10; });

// ---- the real code, sliced out of page.js ----
const src = fs.readFileSync(pagePath, 'utf8');
const cut = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a + from.length);
  if (a < 0 || b < 0) throw new Error('page.js marker not found: ' + from.trim());
  return src.slice(a, b);
};
const code = [
  cut('  function wrap(owner, name, build) {', '\n  const wanted'),
  cut('  const boxTag =', '\n  const findBox') + cut('  const findBox =', '\n  };') + '\n  };',
  src.includes('function rangesOf(') ? cut('  // A SourceBuffer\'s buffered ranges', '  function measure(') : '',
  cut('  /* rebuild: reading the stream */', '  function storeFor('),
].join('\n');
const trims = src.includes('function keepBuffered(');

// ---- stand-ins ----
class Ranges {
  constructor(list) { this.list = list; }
  get length() { return this.list.length; }
  start(i) { return this.list[i][0]; }
  end(i) { return this.list[i][1]; }
}
const merge = list => {
  list.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const r of list) { const l = out[out.length - 1]; if (l && r[0] <= l[1] + 1e-6) l[1] = Math.max(l[1], r[1]); else out.push([...r]); }
  return out;
};
const cutOut = (list, s, e) => merge(list.flatMap(([a, b]) => (b <= s || a >= e) ? [[a, b]] : [a < s ? [a, s] : null, b > e ? [e, b] : null].filter(Boolean)));
let listenerMs = 0;
class FakeSourceBuffer extends EventTarget {
  constructor(managed) { super(); this.ranges = []; this.updating = false; this.timestampOffset = 0; this.detached = false; if (managed) this.onbufferedchange = null; }
  get buffered() { if (this.detached) throw new Error('InvalidStateError'); return new Ranges(this.ranges.map(r => [...r])); }
  fire(type) { const t = performance.now(); this.dispatchEvent(new Event(type)); listenerMs += performance.now() - t; }
  finish() { this.updating = false; this.fire('updateend'); if ('onbufferedchange' in this) this.fire('bufferedchange'); }
  appendBuffer(data) { this.updating = true; this.pending = data.range; }
  complete() { if (this.pending) this.ranges = merge([...this.ranges, this.pending]); this.pending = null; this.finish(); }
  remove(s, e) { this.updating = true; this.ranges = cutOut(this.ranges, s, e); this.finish(); }
  abort() {}
  evict(upTo) { this.ranges = cutOut(this.ranges, -Infinity, upTo); if ('onbufferedchange' in this) this.fire('bufferedchange'); }
}

const settle = () => new Promise(r => setTimeout(r, 30));
const mem = async () => { for (let i = 0; i < 3; i++) { global.gc(); await settle(); } const m = process.memoryUsage(); return (m.heapUsed + m.arrayBuffers) / 1048576; };

async function run(managed) {
  class FakeMediaSource extends EventTarget {
    constructor() { super(); this.sbs = []; }
    addSourceBuffer() { const sb = new FakeSourceBuffer(managed); this.sbs.push(sb); return sb; }
    detach() { for (const sb of this.sbs) sb.detached = true; this.dispatchEvent(new Event('sourceclose')); }
  }
  const fakeURL = { createObjectURL: () => 'blob:' + Math.random() };
  const api = new Function('window', 'URL', 'audioPath', 'noteError',
    code + '\nreturn { storesIn, sourceAt, newest: () => newestStore, slack: typeof SLACK_S === "number" ? SLACK_S : 0 };')(
    { MediaSource: FakeMediaSource, SourceBuffer: FakeSourceBuffer, URL: fakeURL }, fakeURL, 'rebuild', () => {});

  const sources = []; // weak, so only page.js's own references keep a MediaSource alive
  const live = () => sources.map(w => w.deref()).filter(Boolean);
  const held = () => {
    let frames = 0, bytes = 0;
    for (const ms of live()) { const s = api.storesIn.get(ms); if (s) { frames += s.frames.length; for (const f of s.frames) bytes += f.data.byteLength; } }
    return { frames, mb: bytes / 1048576 };
  };
  const rows = [];
  let holes = 0, misses = 0, maxExcess = 0;
  listenerMs = 0;
  const base = await mem();
  const row = async label => { const h = held(); rows.push({ label, frames: h.frames, mb: h.mb, mem: (await mem()) - base, sourceAt: api.sourceAt.size }); };

  for (let v = 0; v < VIDEOS; v++) {
    const minutes = v === 0 ? FIRST_MIN : LATER_MIN;
    const ms = new FakeMediaSource();
    sources.push(new WeakRef(ms));
    fakeURL.createObjectURL(ms);
    const sb = ms.addSourceBuffer('audio/mp4; codecs="mp4a.40.2"');
    sb.appendBuffer(init);
    sb.complete();
    const usable = frags.filter(f => f.end <= minutes * 60 + 1e-6);
    let next = 0;
    for (let now = 0; now < minutes * 60; now += 1) {
      while (next < usable.length && usable[next].t < now + AHEAD) {
        const f = usable[next++];
        sb.appendBuffer(Object.assign(new Uint8Array(f.bytes), { range: [f.t, f.end] }));
        if (managed && next % 7 === 0) sb.evict(now - BEHIND); // Safari evicting while the append is still updating
        sb.complete();
      }
      if (now > BEHIND && now % 10 === 0) sb.remove(0, now - BEHIND);
      const store = api.storesIn.get(ms) || api.newest();
      if (store && now % 5 === 0) {
        const heldS = store.frames.reduce((n, f) => n + f.d, 0);
        const bufS = sb.ranges.reduce((n, [a, b]) => n + b - a, 0);
        maxExcess = Math.max(maxExcess, heldS - bufS);
        if (heldS - bufS > (2 * api.slack + 0.05) * Math.max(1, sb.ranges.length)) misses++; // the Goals tolerance
        for (let t = now; t < now + NEED; t += 0.5) {
          const fr = store.frames;
          let lo = 0, hi = fr.length;
          while (lo < hi) { const mid = (lo + hi) >> 1; if (fr[mid].t + fr[mid].d + 0.05 > t) hi = mid; else lo = mid + 1; }
          if (sb.ranges.some(([a, b]) => t >= a && t < b) && !(lo < fr.length && fr[lo].t <= t)) { holes++; break; }
        }
      }
      if (v === 0 && (now === 600 || now === 1800 || now === 3599)) await row(`video 1, ${Math.round(now / 60)} min`);
    }
    ms.detach(); // the player moves on to the next video
    await row(`after video ${v + 1}`);
  }
  return { rows, holes, misses, maxExcess, listenerMs };
}

(async () => {
  console.log(`page.js: ${pagePath}${trims ? '' : '  (no frame trimming in this page.js: report only)'}`);
  let failed = false;
  for (const managed of [false, true]) {
    const r = await run(managed);
    console.log(`\n${managed ? 'ManagedSourceBuffer (with mid-append evictions)' : 'SourceBuffer'}`);
    console.log('  reading              frames   audio held   memory   sourceAt');
    for (const x of r.rows) {
      console.log(`  ${x.label.padEnd(20)} ${String(x.frames).padStart(7)} ${x.mb.toFixed(1).padStart(9)} MB ${x.mem.toFixed(1).padStart(6)} MB ${String(x.sourceAt).padStart(8)}`);
    }
    console.log(`  holes where the decoder needs audio: ${r.holes}; most held beyond the player: ${r.maxExcess.toFixed(2)} s; listener time: ${r.listenerMs.toFixed(0)} ms`);
    if (trims) {
      const last = r.rows[r.rows.length - 1];
      if (r.holes) { failed = true; console.log('  FAIL: holes where the decoder needs audio'); }
      if (r.misses) { failed = true; console.log(`  FAIL: held more than the player beyond the tolerance ${r.misses} times`); }
      if (last.mb > 0.5) { failed = true; console.log('  FAIL: audio kept after the videos ended'); }
    }
  }
  if (trims) console.log(failed ? '\nchecks fail' : '\nchecks pass');
  process.exit(failed ? 1 : 0);
})();
