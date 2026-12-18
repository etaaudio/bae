// Presets: Tone's settings as a named share link, https://bestaudioenhancer.com/p#v=1&n=Late+Night&tube=300b&td=3
// Only settings that differ from the defaults go in the link; anything left out is the default.
// A link comes from anyone, so decoding keeps only known keys, in range; the rest is dropped.
// Used by popup.js and share.js (the content script on the link's page); node test/preset.js checks it.
// eslint-disable-next-line no-unused-vars
const Preset = (() => {
  const LINK = 'https://bestaudioenhancer.com/p#';
  const NAME_MAX = 40;
  const TUBES = { '300b': '300B', 845: '845', '6sn7': '6SN7', '12au7': '12AU7', tape: 'Tape', vinyl: 'Vinyl' };
  const OLD_SATURATORS = ['soft', 'hard', 'asym', 'gentle']; // 5.2's, now shapes in the Saturator's bands
  const MODES = { stereo: 'stereo', mid: 'mid only', side: 'side only' };
  const FEEDS = { light: 'Light', medium: 'Medium', strong: 'Strong', custom: 'Custom', mono: 'Mono', resistor: 'Resistor' };
  const GUARDS = { limiter: 'Intelligent', cap: 'Gain limit', off: 'Off' };
  const STAGES = ['beef', 'tube', 'sat', 'feed', 'conv', 'pad', 'guard'];

  // A number setting: its link key, range and step (the popup's sliders).
  const num = (key, lo, hi, step) => ({ key, ok: v => { const n = Number(v); return v !== '' && n >= lo && n <= hi && Math.abs(n / step - Math.round(n / step)) < 1e-9; } });
  const pick = (key, names) => ({ key, ok: v => Object.prototype.hasOwnProperty.call(names, v) });
  const list = (key, ok) => ({ key, ok: v => { const l = String(v).split(','); return l.length === 5 && l.every(ok); } });
  // setting -> link key and check. Values stay strings, as storage keeps them.
  const FIELDS = {
    tube: { key: 'tube', ok: v => v === 'off' || pick('', TUBES).ok(v) },
    tubeDrive: num('td', 0, 12, 0.5), tubeMix: num('tm', 0, 100, 1),
    // Saturator (on stored as true/false), as harmonics.js keeps it: shape:drive:mix for bass, mid, treble; two crossovers; stereo, mid or side
    satOn: { key: 'sat', ok: v => v === 'true' || v === 'false' },
    satBands: { key: 'sb', ok: v => { const l = String(v).split(','); return l.length === 3 && l.every(b => /^(off|soft|hard|asym|gentle|300b|845|6sn7|12au7|tape|vinyl):\d{1,2}(\.5)?:\d{1,3}$/.test(b) && Number(b.split(':')[1]) <= 12 && Number(b.split(':')[2]) <= 100); } },
    satXo: { key: 'sx', ok: v => { const [lo, hi] = String(v).split(',').map(Number); return /^\d+,\d+$/.test(v) && lo >= 60 && lo <= 1000 && hi >= 1000 && hi <= 10000 && hi >= 2 * lo; } },
    satMode: pick('sm', MODES),
    crossfeed: { key: 'xf', ok: v => v === 'off' || pick('', FEEDS).ok(v) },
    feedDb: num('fdb', 1, 15, 0.5), feedHz: num('fhz', 300, 2000, 10), feedUs: num('fus', 100, 700, 10),
    feedRes: num('fres', 0, 6, 1), feedSrc: num('fsrc', -1, 3, 1),
    beef: { key: 'bm', ok: v => v === 'off' || num('', 5, 500, 1).ok(v) }, beefDb: num('bdb', -12, 12, 1),
    guardMode: pick('guard', GUARDS),
    order: { key: 'order', ok: v => String(v).split(',').sort().join() === STAGES.slice().sort().join() }
  };
  const DEFAULTS = {
    tube: 'off', tubeDrive: '0', tubeMix: '100', satOn: 'false', satBands: 'asym:6:100,soft:3:100,off:0:100', satXo: '250,2500', satMode: 'stereo',
    crossfeed: 'off', feedDb: '6', feedHz: '700', feedUs: '280', feedRes: '6', feedSrc: '0',
    beef: 'off', beefDb: '12', guardMode: 'limiter', order: 'beef,tube,sat,feed,conv,pad,guard'
  };

  // Names are shown as text only; spaces collapse, control and direction characters go, and they're cut to NAME_MAX.
  // eslint-disable-next-line no-control-regex
  const cleanName = name => String(name || '').replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').trim().slice(0, NAME_MAX);

  // settings -> link
  function link(name, settings) {
    const params = new URLSearchParams({ v: '1', n: cleanName(name) || 'Preset' });
    for (const [setting, field] of Object.entries(FIELDS)) {
      const value = String(settings[setting] ?? DEFAULTS[setting]);
      if (value !== DEFAULTS[setting] && field.ok(value)) params.set(field.key, value);
    }
    return LINK + params.toString();
  }

  // link (or just its #part) -> { name, values } with every preset setting filled in, or null if it isn't one.
  function read(text) {
    const hash = String(text).trim().split('#')[1];
    if (hash == null || hash.length > 2000) return null;
    const params = new URLSearchParams(hash);
    if (params.get('v') !== '1') return null; // a later version: this build can't read it
    const name = cleanName(params.get('n'));
    if (!name) return null;
    const values = { ...DEFAULTS };
    const order = (params.get('order') || '').split(',');
    if (order.length === 6 && !order.includes('sat') && order.includes('tube')) { // a 5.2 order: the Saturator after Harmonics
      order.splice(order.indexOf('tube') + 1, 0, 'sat');
      params.set('order', order.join(','));
    }
    for (const [setting, field] of Object.entries(FIELDS)) {
      const value = params.get(field.key);
      if (value != null && field.ok(value)) values[setting] = value;
    }
    // A 5.2 link with a saturator: the Saturator with that shape above its high-pass (harmonics.js's upgradeSaturator).
    const old = params.get('tube');
    if (OLD_SATURATORS.includes(old)) {
      const drive = num('', 0, 24, 0.5).ok(params.get('td')) ? params.get('td') : '0';
      const hp = num('', 60, 1000, 10).ok(params.get('hp')) ? params.get('hp') : '150';
      const band = old + ':' + Math.min(12, Number(drive)) + ':' + values.tubeMix; // 5.2 went to +24
      Object.assign(values, { tube: 'off', tubeDrive: '0', tubeMix: '100', satOn: 'true', satBands: 'off:0:100,' + band + ',' + band, satXo: hp + ',2500' });
    }
    values.satOn = values.satOn === 'true'; // stored as a switch
    // The popup keeps the last tube and crossfeed picks while they're off; set them to what this preset uses.
    if (values.tube !== 'off') values.tubeName = values.tube;
    if (values.crossfeed !== 'off') values.feedName = values.crossfeed;
    if (values.beef !== 'off') values.beefHz = values.beef;
    return { name, values };
  }

  // values -> one line per effect, for the confirmation.
  function describe(values) {
    const lines = [];
    if (values.tube !== 'off') lines.push('Harmonics: ' + TUBES[values.tube] + (Number(values.tubeDrive) ? ', drive +' + values.tubeDrive + ' dB' : '') + (values.tubeMix !== '100' ? ', mix ' + values.tubeMix + '%' : ''));
    if (values.satOn) lines.push('Saturator: ' + MODES[values.satMode] + ', ' + values.satBands.split(',').map((b, i) => ['bass', 'mid', 'treble'][i] + ' ' + (TUBES[b.split(':')[0]] || b.split(':')[0])).join(', '));
    if (values.crossfeed !== 'off') lines.push('Crossfeed: ' + FEEDS[values.crossfeed]);
    if (values.beef !== 'off') lines.push('B-Mode: ' + (values.beefDb > 0 ? '+' : '') + values.beefDb + ' dB at ' + values.beef + ' Hz');
    if (values.guardMode !== 'limiter') lines.push('Peak guard: ' + GUARDS[values.guardMode]);
    return lines.length ? lines : ['Every effect off'];
  }

  // Saves a read preset at the top of the list (replacing one of the same name) and switches to it.
  // Purist goes off, or it wouldn't be heard; unityAt so this switch wins over an older one (shared with Lyte).
  async function add(api, preset) {
    const { presets = [] } = await api.storage.local.get({ presets: [] });
    const list = [{ name: preset.name, link: link(preset.name, preset.values) }, ...(Array.isArray(presets) ? presets : []).filter(p => p && p.name !== preset.name)];
    await api.storage.local.set({ ...preset.values, unity: false, unityAt: Date.now(), presets: list.slice(0, 50) });
  }

  return { LINK, NAME_MAX, link, read, describe, cleanName, add };
})();
if (typeof module === 'object') module.exports = Preset;
