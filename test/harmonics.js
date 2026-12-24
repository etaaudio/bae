// Checks harmonics.js: the Saturator's band settings, curves, and the 5.3 upgrade from the old saturators.
// Run: node test/harmonics.js
const assert = require('assert');
const fs = require('fs');
const read = name => fs.readFileSync(require('path').join(__dirname, '..', name), 'utf8');
const H = new Function(read('tube.js') + read('harmonics.js') +
  ';return { parseBands, bandsText, parseXo, bandCurve, satMakeup, upgradeSaturator, TUBE_CURVES, TUBE_SPAN };')();

assert.strictEqual(H.bandsText(H.parseBands('asym:6:100,soft:3.5:80,off:0:100')), 'asym:6:100,soft:3.5:80,off:0:100');
assert.strictEqual(H.bandsText(H.parseBands('evil:1:1,x,y')), 'asym:6:100,soft:3:100,off:0:100', 'bad bands: the defaults');
assert.strictEqual(H.bandsText(H.parseBands('300b:20:100,tape:12:50,vinyl:0:100')), '300b:12:100,tape:12:50,vinyl:0:100', 'tubes and media; drive tops out at +12');
// A model at 0 dB drive is Harmonics' own curve; at +6 its 1/k makeup keeps small signals at their level.
const table = H.TUBE_CURVES['300b'];
assert.ok(H.bandCurve({ shape: '300b', drive: 0, mix: 100 }, H.TUBE_SPAN, table.length).every((y, i) => Math.abs(y - table[i]) < 1e-9), '300b at 0 dB: its table');
const driven = H.bandCurve({ shape: 'tape', drive: 6, mix: 100 }, H.TUBE_SPAN, 4001);
assert.ok(Math.abs((driven[2001] - driven[1999]) / (2 * H.TUBE_SPAN * 2 / 4000) - 1) < 0.05, 'tape at +6: unity slope at 0');
assert.deepStrictEqual(H.parseXo('100,5000'), [100, 5000]);
assert.deepStrictEqual(H.parseXo('900,1000'), [250, 2500], 'treble at least an octave above bass');
assert.deepStrictEqual(H.bandCurve({ shape: 'off', drive: 0, mix: 100 }, 2, 5), [-2, -1, 0, 1, 2], 'off: a straight line');
const half = H.bandCurve({ shape: 'hard', drive: 6, mix: 50 }, 1, 3);
const makeup = H.satMakeup('hard', 6, 0.5);
assert.ok(Math.abs(half[1]) < 1e-12 && Math.abs(half[2] - makeup) < 1e-12, 'hard at full swing: full scale, mixed or not, times its makeup');
assert.ok(Math.abs(H.satMakeup('asym', 12, 1) - 0.4567779928295415) < 1e-6, 'the same makeup as BAE Sender');
assert.ok(Math.abs(H.satMakeup('soft', 12, 0) - 1) < 1e-3, 'no mix: no change');
for (const shape of ['soft', 'hard', 'asym', 'gentle']) for (const drive of [0, 6, 12]) for (const mix of [50, 100])
  assert.ok(H.bandCurve({ shape, drive, mix }, 1, 101).every(y => Math.abs(y) < 1.1), shape + ' +' + drive + ': peaks stay near full scale or under');

const soft = H.upgradeSaturator({ tube: 'soft', tubeName: 'soft', tubeDrive: '18', tubeMix: '80', tubeHp: '200', order: 'beef,tube,feed,conv,pad,guard' });
assert.deepStrictEqual(soft, { order: 'beef,tube,sat,feed,conv,pad,guard', tubeName: '300b', tube: 'off', tubeDrive: '0', tubeMix: '40',
  satOn: true, satBands: 'off:0:100,soft:12:80,soft:12:80', satXo: '200,2500' }); // 5.2's +18: +12 now
assert.deepStrictEqual(H.upgradeSaturator({ tube: 'off', tubeName: '300b', order: 'beef,tube,sat,feed,conv,pad,guard' }), {}, 'tubes and 5.3 untouched');
assert.strictEqual(H.upgradeSaturator({ tube: 'off', tubeName: 'hard', tubeDrive: '3', tubeMix: '100', tubeHp: '150' }).satOn, false, 'stays off');
assert.deepStrictEqual(H.upgradeSaturator({ tube: 'custom', tubeName: 'custom' }), { tubeName: '300b', tubeDrive: '0', tubeMix: '40', tube: 'off' }, "5.2's Custom: back to a model, off");
console.log('harmonics: ok');
