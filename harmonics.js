// SPDX-License-Identifier: MPL-2.0
// BAE. Copyright (C) 2026 ETA Audio LLC.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// harmonics.js: builds a curve for the Harmonics stage from the level of each
// harmonic, for the Custom setting. Loaded with bridge.js (which sends page.js
// the curve) and with the popup (which draws it). Vinyl in tube.js is built the
// same way, by from_levels in bae/saturation/bae_tubes.py: keep the two alike.
//
// The curve is x plus one Chebyshev term per harmonic: a full swing (x from -1
// to 1) through T_k comes out as exactly the kth harmonic, so the levels are
// what a full swing gets. Signs alternate in pairs so the curve keeps rising,
// like a tube's; if the levels asked for would still make it fold back, they
// are all toned down together until it doesn't. Then unity gain at 0, and past
// a full swing it rounds off with a tanh, both ways (tube.js's grid swing span).

const HARMONIC_SIGNS = [-1, -1, 1, 1, -1]; // 2nd..6th
const HARMONIC_SOFT = 0.12;

// levels: dB below the tone at a full swing, for the 2nd to 6th harmonic.
// phases: 1 or -1 each; -1 turns that harmonic upside down (Custom's lower half).
// eslint-disable-next-line no-unused-vars
function harmonicsCurve(levels, span, phases, points) {
  const n = points || 4097;
  const x = i => span * (2 * i / (n - 1) - 1);
  const amp = levels.map((db, i) => HARMONIC_SIGNS[i] * (phases ? phases[i] : 1) * Math.pow(10, db / 20));
  const terms = v => { // sum of a_k T_k(v), |v| <= 1, by the recurrence
    let t0 = 1, t1 = v, sum = 0;
    for (let k = 2; k <= 6; k++) {
      const t2 = 2 * v * t1 - t0;
      sum += amp[k - 2] * t2;
      t0 = t1; t1 = t2;
    }
    return sum;
  };
  const inner = [];
  for (let i = 0; i < n; i++) if (Math.abs(x(i)) <= 1) inner.push(i);
  const rises = scale => inner.every((i, j) => j === 0 || x(i) + scale * terms(x(i)) > x(inner[j - 1]) + scale * terms(x(inner[j - 1])));
  let scale = 1;
  if (!rises(1)) {
    let lo = 0, hi = 1;
    for (let k = 0; k < 30; k++) { scale = (lo + hi) / 2; if (rises(scale)) lo = scale; else hi = scale; }
    scale = lo;
  }
  const y = new Array(n);
  for (const i of inner) y[i] = x(i) + scale * terms(x(i));
  const mid = (n - 1) / 2;
  const zero = y[mid];
  const slope = (y[mid + 1] - y[mid - 1]) / (x(mid + 1) - x(mid - 1));
  for (const i of inner) y[i] = (y[i] - zero) / slope;
  const i1 = inner[inner.length - 1], i0 = inner[0];
  const s1 = (y[i1] - y[i1 - 8]) / (x(i1) - x(i1 - 8));
  const s0 = (y[i0 + 8] - y[i0]) / (x(i0 + 8) - x(i0));
  for (let i = 0; i < n; i++) {
    if (x(i) > 1) y[i] = y[i1] + HARMONIC_SOFT * Math.tanh((x(i) - 1) * s1 / HARMONIC_SOFT);
    else if (x(i) < -1) y[i] = y[i0] - HARMONIC_SOFT * Math.tanh((-1 - x(i)) * s0 / HARMONIC_SOFT);
  }
  return y;
}

// The Custom setting as saved: five whole dB, 2nd to 6th, e.g. "-40,-58,-73,-86,-98",
// and five phases, e.g. "1,1,-1,1,1".
// eslint-disable-next-line no-unused-vars
const parseHarmonics = text => {
  const list = String(text).split(',').map(Number);
  return list.length === 5 && list.every(v => Number.isFinite(v)) ? list.map(v => Math.min(-10, Math.max(-130, v))) : null;
};
// eslint-disable-next-line no-unused-vars
const parsePhases = text => {
  const list = String(text).split(',').map(Number);
  return list.length === 5 && list.every(v => v === 1 || v === -1) ? list : [1, 1, 1, 1, 1];
};

// Saturator shapes: unity slope at 0, x in, y out. Drive is built into the curve (f(kx) over its own
// peak), so a full swing still comes out at full scale and quieter sound comes up to meet it.
const SATURATORS = {
  soft: x => Math.tanh(x), // rounds peaks off: mostly 3rd harmonic
  hard: x => Math.max(-1, Math.min(1, x)), // cuts them flat: every odd harmonic
  asym: x => Math.tanh(x + 0.35) - Math.tanh(0.35), // one side bends sooner: 2nd and 4th too
  gentle: x => (Math.abs(x) >= 1.5 ? Math.sign(x) : x - 4 * x * x * x / 27) // a cubic with no hard edge
};
// eslint-disable-next-line no-unused-vars
function saturatorCurve(name, driveDb, span, points) {
  const n = points || 4097, f = SATURATORS[name], k = Math.pow(10, driveDb / 20);
  const peak = Math.max(Math.abs(f(k)), Math.abs(f(-k)));
  return Array.from({ length: n }, (_, i) => f(k * span * (2 * i / (n - 1) - 1)) / peak);
}
