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
const times = list => list.map(f => Math.round(f.t * 1000) / 1000);
const check = (list, ranges, kept) => {
  const before = list.length;
  const same = list;
  const removed = keepBuffered(list, ranges);
  assert.strictEqual(list, same, 'trimmed in place');
  assert.deepStrictEqual(times(list), kept);
  assert.strictEqual(removed, before - list.length, 'returns how many were removed');
};

// Inside a range: kept; straddling its start or end: kept.
check(frames(9.99, 10, 15, 19.99), [[10, 20]], [9.99, 10, 15, 19.99]);
// Within the margin: kept. Past it: removed.
check(frames(10 - 0.09 - D, 20.09), [[10, 20]], [9.89, 20.09]);
check(frames(10 - 0.11 - D, 20.11), [[10, 20]], []);
// Two ranges with a 5-second gap: the gap goes, both ranges stay.
check(frames(10, 12, 15, 18, 20, 30), [[10, 13], [18, 22]], [10, 12, 18, 20]);
// Before the first range and after the last: removed.
check(frames(1, 2, 10, 11, 30, 40), [[10, 12]], [10, 11]);
// Every frame outside every range: all removed.
check(frames(1, 2, 3), [[10, 20]], []);
// No ranges: nothing removed.
check(frames(1, 2, 3), [], [1, 2, 3]);
// No frames.
check([], [[10, 20]], []);
assert.strictEqual(SLACK_S, 0.1);
console.log('checks pass');
`);
