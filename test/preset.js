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
assert.strictEqual(bad.values.order, 'beef,tube,sat,feed,conv,pad,guard');
assert.strictEqual(Preset.read('#v=2&n=X'), null, 'a later version');
assert.strictEqual(Preset.read('#v=1&n=%20%0A'), null, 'no name');
assert.strictEqual(Preset.read('https://bestaudioenhancer.com/p'), null, 'no #');
assert.strictEqual(Preset.read('#v=1&n=' + 'x'.repeat(3000)), null, 'too long');

// Names: control and direction characters out, cut to 40.
assert.strictEqual(Preset.read('#v=1&n=' + encodeURIComponent('A‮B\n\tC')).name, 'AB C');
assert.strictEqual(Preset.read('#v=1&n=' + 'y'.repeat(60)).name.length, 40);
// Saturator: on, its bands, crossovers and mode travel; bad ones are dropped.
const custom = Preset.read(Preset.link('Bands', { satOn: true, satBands: 'hard:12:50,6sn7:0:100,gentle:3.5:100', satXo: '120,4000', satMode: 'side' }));
assert.strictEqual(custom.values.satBands, 'hard:12:50,6sn7:0:100,gentle:3.5:100');
assert.strictEqual(custom.values.satXo, '120,4000');
assert.strictEqual(custom.values.satMode, 'side');
assert.strictEqual(custom.values.satOn, true);
assert.deepStrictEqual(Preset.describe(custom.values), ['Saturator: side only, bass hard, mid 6SN7, treble gentle']);
const junk = Preset.read('#v=1&n=X&sat=yes&sb=evil:1:1,a,b&sx=900,1000&sm=both').values;
assert.strictEqual(junk.satBands, 'asym:6:100,soft:3:100,off:0:100');
assert.strictEqual(junk.satXo, '250,2500', 'treble at least an octave above bass');
assert.strictEqual(junk.satMode, 'stereo');
assert.strictEqual(junk.satOn, false);
// A 5.2 link with a saturator turns the Saturator on: that shape above its old high-pass. Its order gains the stage.
const old = Preset.read('#v=1&n=Old&tube=asym&td=18&tm=80&hp=200&order=tube,beef,feed,conv,pad,guard').values;
assert.deepStrictEqual([old.tube, old.satOn, old.tubeDrive, old.satBands, old.satXo, old.order],
  ['off', true, '0', 'off:0:100,asym:12:80,asym:12:80', '200,2500', 'tube,sat,beef,feed,conv,pad,guard']);
console.log('preset: ok');
