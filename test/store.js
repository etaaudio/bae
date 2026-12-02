// Checks keepBuffered (the rebuild frame store's trim) in page.js outside a browser.
// Run: node test/store.js page.js
// Runs the block between the keepBuffered markers, with the checks appended to it.
const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8');
const start = src.indexOf('  // keepBuffered: start');
const end = src.indexOf('  // keepBuffered: end');
if (start < 0 || end < 0) throw new Error('keepBuffered markers not found');
const block = src.slice(start, end);
eval(block + `
const assert = require('assert');
const D = 0.02; // one frame
const frames = (...starts) => starts.map(t => ({ t, d: D, data: null }));
const round = t => Math.round(t * 1000) / 1000;
const times = list => list.map(f => round(f.t));
const check = (list, ranges, kept) => {
  const before = list.length;
  const same = list;
  const removed = keepBuffered(list, ranges);
  assert.strictEqual(list, same, 'trimmed in place');
  assert.deepStrictEqual(times(list), kept);
  assert.strictEqual(removed, before - list.length, 'returns how many were removed');
};

const S = SLACK_S; // the margin around each range
// Inside a range: kept; straddling its start or end: kept.
check(frames(99.99, 100, 150, 199.99), [[100, 200]], [99.99, 100, 150, 199.99]);
// Within the margin: kept. Past it: removed.
check(frames(100 - (S - 1) - D, 200 + S - 1), [[100, 200]], [round(100 - (S - 1) - D), 200 + S - 1]);
check(frames(100 - (S + 1) - D, 200 + S + 1), [[100, 200]], []);
// Two ranges with a gap wider than both margins: the middle of the gap goes, both ranges stay.
check(frames(100, 105, 100 + 10 + S + 5, 200 + 2 * S + 30, 200 + 2 * S + 35), [[100, 110], [200 + 2 * S + 30, 210 + 2 * S + 30]], [100, 105, 200 + 2 * S + 30, 200 + 2 * S + 35]);
// Before the first range and after the last, beyond the margin: removed.
check(frames(100 - S - 10, 100, 105, 110 + S + 10), [[100, 110]], [100, 105]);
// Every frame outside every range: all removed.
check(frames(1, 2, 3), [[100 + S, 110 + S]], []);
// No ranges: nothing removed.
check(frames(1, 2, 3), [], [1, 2, 3]);
// No frames.
check([], [[10, 20]], []);
assert(S > 0);
console.log('checks pass');
`);
