// Checks preset links (preset.js): round trip, defaults left out, bad input dropped.
// Run: node test/preset.js
const assert = require('assert');
const Preset = require('../preset.js');

// Round trip: only changes go in the link, and they come back.
const mine = { tube: '300b', tubeDrive: '3', crossfeed: 'light', beef: '20', beefDb: '12', guardMode: 'limiter', speed: 2, outputId: 'x' };
const link = Preset.link('Late Night', mine);
assert.strictEqual(link, 'https://bestaudioenhancer.com/p#v=1&n=Late+Night&tube=300b&td=3&xf=light&bm=20');
const back = Preset.read(link);
assert.strictEqual(back.name, 'Late Night');
assert.strictEqual(back.values.tube, '300b');
assert.strictEqual(back.values.tubeName, '300b');
assert.strictEqual(back.values.feedName, 'light');
assert.strictEqual(back.values.beefHz, '20');
assert.strictEqual(back.values.feedDb, '6', 'left out: the default');
assert.ok(!('speed' in back.values) && !('outputId' in back.values), 'only Tone settings');
assert.deepStrictEqual(Preset.describe(back.values), ['Harmonics: 300B, drive +3 dB', 'Crossfeed: Light', 'B-Mode: +12 dB at 20 Hz']);
// Same link again from what was read.
assert.strictEqual(Preset.link(back.name, back.values), link);

// Hostile or broken input: unknown keys, out of range, off-step, wrong version, no name.
const bad = Preset.read('https://bestaudioenhancer.com/p#v=1&n=X&tube=evil&td=99&tm=50.5&xf=__proto__&bm=1000&bdb=-13&order=beef,beef,feed,conv,pad,guard&unity=true&irData=AAAA');
assert.deepStrictEqual(Object.keys(bad.values).sort(), Object.keys(Preset.read('#v=1&n=X').values).sort());
assert.strictEqual(bad.values.tube, 'off');
assert.strictEqual(bad.values.tubeDrive, '0');
assert.strictEqual(bad.values.crossfeed, 'off');
assert.strictEqual(bad.values.beef, 'off');
assert.strictEqual(bad.values.order, 'beef,tube,feed,conv,pad,guard');
assert.strictEqual(Preset.read('#v=2&n=X'), null, 'a later version');
assert.strictEqual(Preset.read('#v=1&n=%20%0A'), null, 'no name');
assert.strictEqual(Preset.read('https://bestaudioenhancer.com/p'), null, 'no #');
assert.strictEqual(Preset.read('#v=1&n=' + 'x'.repeat(3000)), null, 'too long');

// Names: control and direction characters out, cut to 40.
assert.strictEqual(Preset.read('#v=1&n=' + encodeURIComponent('A‮B\n\tC')).name, 'AB C');
assert.strictEqual(Preset.read('#v=1&n=' + 'y'.repeat(60)).name.length, 40);
// Custom harmonics keep their levels and phases.
const custom = Preset.read(Preset.link('Bars', { tube: 'custom', tubeCustom: '-30,-50,-70,-90,-110', tubePhase: '1,-1,1,-1,1' }));
assert.strictEqual(custom.values.tubeCustom, '-30,-50,-70,-90,-110');
assert.strictEqual(custom.values.tubePhase, '1,-1,1,-1,1');
console.log('preset: ok');
