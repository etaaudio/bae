// SPDX-License-Identifier: MPL-2.0
// BAE. Copyright (C) 2026 ETA Audio LLC.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// harmonics.js: the Saturator, a saturator in three bands. Loaded with bridge.js (which sends
// page.js each band's curve) and with the popup (which draws each band's harmonics).
//
// It splits the sound at two crossovers (satXo) into bass, mid and treble; each band has its own
// shape, drive and mix (satBands). satMode picks what goes through them: left and right (stereo),
// or only the mid (L+R) or only the side (L-R), the other passing clean.

// Saturator shapes: unity slope at 0, x in, y out. Drive is built into the curve (f(kx) over its own
// peak); satMakeup then keeps the loudness.
const SATURATORS = {
  soft: x => Math.tanh(x), // rounds peaks off: mostly 3rd harmonic
  hard: x => Math.max(-1, Math.min(1, x)), // cuts them flat: every odd harmonic
  asym: x => Math.tanh(x + 0.35) - Math.tanh(0.35), // one side bends sooner: 2nd and 4th too
  gentle: x => (Math.abs(x) >= 1.5 ? Math.sign(x) : x - 4 * x * x * x / 27) // a cubic with no hard edge
};
function saturatorCurve(name, driveDb, span, points) {
  const n = points || 4097, f = SATURATORS[name], k = Math.pow(10, driveDb / 20);
  const peak = Math.max(Math.abs(f(k)), Math.abs(f(-k)));
  return Array.from({ length: n }, (_, i) => f(k * span * (2 * i / (n - 1) - 1)) / peak);
}

// The gain that keeps a saturator as loud as the clean sound, whatever the drive and mix. Worked out once from the
// curve, not from the music: noise at -16 dBFS RMS, music mastered to a usual -14 without its bass, comes out as
// strong as it went in (without its DC, which page.js takes out). BAE Sender's dsp.rs has the same maths.
function satMakeup(name, driveDb, mix) {
  const f = SATURATORS[name], k = Math.pow(10, driveDb / 20), sigma = Math.pow(10, -16 / 20);
  const peak = Math.max(Math.abs(f(k)), Math.abs(f(-k)));
  let w = 0, mean = 0, power = 0;
  for (let i = -400; i <= 400; i++) {
    const z = i / 100, p = Math.exp(-z * z / 2), y = mix * f(k * sigma * z) / peak + (1 - mix) * sigma * z;
    w += p; mean += p * y; power += p * y * y;
  }
  return sigma / Math.sqrt(power / w - (mean / w) ** 2);
}

// As saved: "shape:drive:mix" for bass, mid and treble, e.g. "asym:6:100,soft:3:100,off:0:100";
// crossovers "250,2500" (Hz); mode "stereo", "mid" or "side".
const SAT_DEFAULTS = { satBands: 'asym:6:100,soft:3:100,off:0:100', satXo: '250,2500', satMode: 'stereo' };
// A band's shape: a saturator above, or one of Harmonics' models (tube.js), drive ahead of its curve.
const TUBE_SHAPES = ['300b', '845', '6sn7', '12au7', 'tape', 'vinyl'];
const SAT_BAND = /^(off|soft|hard|asym|gentle|300b|845|6sn7|12au7|tape|vinyl):\d{1,2}(\.5)?:\d{1,3}$/;
const SAT_DRIVE_MAX = 12; // dB
const SAT_XO = [[60, 1000], [1000, 10000]]; // each crossover's range; treble starts at least an octave above bass
// eslint-disable-next-line no-unused-vars
const SAT_MODES = ['stereo', 'mid', 'side'];
const parseBands = text => {
  const bands = String(text).split(',');
  const ok = bands.length === 3 && bands.every(band => SAT_BAND.test(band));
  return (ok ? bands : SAT_DEFAULTS.satBands.split(',')).map(band => {
    const [shape, drive, mix] = band.split(':');
    return { shape, drive: Math.min(SAT_DRIVE_MAX, Number(drive)), mix: Math.min(100, Number(mix)) };
  });
};
// eslint-disable-next-line no-unused-vars
const bandsText = bands => bands.map(b => b.shape + ':' + b.drive + ':' + b.mix).join(',');
// eslint-disable-next-line no-unused-vars
const parseXo = text => {
  const [lo, hi] = String(text).split(',').map(Number);
  const ok = lo >= SAT_XO[0][0] && lo <= SAT_XO[0][1] && hi >= SAT_XO[1][0] && hi <= SAT_XO[1][1] && hi >= 2 * lo;
  return ok ? [lo, hi] : SAT_DEFAULTS.satXo.split(',').map(Number);
};

// A model at a drive, as page.js runs Harmonics: gain k into the curve (held past its ends), 1/k after.
function tubeCurve(name, driveDb, span, points) {
  const n = points || 4097, table = TUBE_CURVES[name], last = table.length - 1, k = Math.pow(10, driveDb / 20);
  return Array.from({ length: n }, (_, i) => {
    const at = Math.min(last, Math.max(0, (k * span * (2 * i / (n - 1) - 1) / TUBE_SPAN + 1) / 2 * last));
    const j = Math.min(last - 1, Math.floor(at));
    return (table[j] + (table[j + 1] - table[j]) * (at - j)) / k;
  });
}

// A band's curve with its mix in. Off is a straight line: it still runs through a shaper, so it
// stays in step with the bands that don't.
// eslint-disable-next-line no-unused-vars
function bandCurve(band, span, points) {
  const n = points || 4097;
  const sat = band.shape === 'off' ? null : SATURATORS[band.shape] ? saturatorCurve(band.shape, band.drive, span, n) : tubeCurve(band.shape, band.drive, span, n);
  const mix = sat ? band.mix / 100 : 0;
  const g = SATURATORS[band.shape] ? satMakeup(band.shape, band.drive, mix) : 1;
  return Array.from({ length: n }, (_, i) => {
    const x = span * (2 * i / (n - 1) - 1);
    return sat ? g * (mix * sat[i] + (1 - mix) * x) : x;
  });
}

// 5.3: the saturator left Harmonics for a stage of its own. A 5.2 saturator turns the Saturator on
// with its shape in mid and treble and the bass below its old high-pass clean; Harmonics goes back
// to a model (5.2's own Custom went with it). An order without the new stage gets it after Harmonics.
// Returns only what changes.
// eslint-disable-next-line no-unused-vars
function upgradeSaturator(settings) {
  const out = {};
  const order = typeof settings.order === 'string' ? settings.order.split(',') : null;
  if (order && order.length === 6 && !order.includes('sat') && order.includes('tube')) {
    order.splice(order.indexOf('tube') + 1, 0, 'sat');
    out.order = order.join(',');
  }
  const old = name => !!SATURATORS[name] || name === 'custom';
  if (!old(settings.tube) && !old(settings.tubeName)) return out;
  const was = SATURATORS[settings.tubeName] ? settings.tubeName : SATURATORS[settings.tube] ? settings.tube : '';
  Object.assign(out, { tubeName: '300b', tubeDrive: '0', tubeMix: '40' }); // the 300B at 1% (popup.js's HARMONICS_1PCT)
  if (old(settings.tube)) out.tube = 'off';
  if (!was) return out;
  const drive = Math.round(Math.min(SAT_DRIVE_MAX, Math.max(0, Number(settings.tubeDrive) || 0)) * 2) / 2; // 5.2 went to +24
  const mix = Number.isFinite(Number(settings.tubeMix)) ? Math.round(Math.min(100, Math.max(0, Number(settings.tubeMix)))) : 100;
  const band = was + ':' + drive + ':' + mix;
  const hp = Math.round(Math.min(1000, Math.max(60, Number(settings.tubeHp) || 150)) / 10) * 10;
  return Object.assign(out, { satOn: !!SATURATORS[settings.tube], satBands: 'off:0:100,' + band + ',' + band, satXo: hp + ',2500' });
}
