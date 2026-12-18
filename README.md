# BAE

B-audio Enhancer. A browser extension for people who care how YouTube and Spotify's web player sound.
One folder runs in Safari, Chrome and Firefox.

[**Add to Chrome**](https://chromewebstore.google.com/detail/bae/adcedldohenmfnfdpfnmdcplfipfigbe) · [Downloads](https://github.com/etaaudio/bae/releases/latest) · [Changelog](CHANGELOG.md) · [bestaudioenhancer.com](https://bestaudioenhancer.com)

![BAE: hear the web the way it was mastered](screenshots/marquee.png)

<p>
  <img src="screenshots/signal-path.png" width="49%" alt="The signal path: source, volume and output glowing blue on one wire, B-Mode and Harmonics amber, the Purist card amber and reading Tone">
  <img src="screenshots/tone.png" width="49%" alt="Tone folded: only the effects that are on, B-Mode, Harmonics and Crossfeed, as amber cards on the wire">
  <img src="screenshots/purist.png" width="49%" alt="Purist on: the card and the whole path turn green, full digital level, nothing processed">
  <img src="screenshots/purist-panel.png" width="49%" alt="Purist folds the panel away: the full signal path on the left, and on the right only source, volume and output, all green">
  <img src="screenshots/harmonics.png" width="49%" alt="Harmonics: a 300B's 2nd to 6th harmonics drawn as bars, with drive and mix">
  <img src="screenshots/saturator.png" width="49%" alt="Saturator (5.2): an asymmetric shape at +12 dB with a 200 Hz high-pass; 5.3 makes it a three-band stage of its own">
  <img src="screenshots/harmonics-custom.png" width="49%" alt="Custom harmonics (5.2): bars moved up to 10 dB from the 845; 5.3 replaces them with the three-band Saturator">
  <img src="screenshots/set-to-0db.png" width="49%" alt="Set to 0 dB: a green tile holding the tab at full level, the Playing now bar green">
  <img src="screenshots/true-level.png" width="49%" alt="Volume: the true output level, gain making up YouTube's 2.2 dB turn-down to reach 0 dB">
  <img src="screenshots/hear.png" width="49%" alt="The live readout: FLAC, 96 kHz, on the path from source to output">
  <img src="screenshots/crossfeed.png" width="49%" alt="Crossfeed drawn: Strong spreads the sound to about 26 degrees on a stage out of your head, with the delay slider blue up to 630 µs">
  <img src="screenshots/resistor.png" width="49%" alt="Resistor crossfeed: a 1 MΩ resistor between left and right from a 1 Ω source, -120 dB, with the circuit and its level curve">
  <img src="screenshots/bass.png" width="49%" alt="B-Mode: the bass shelf drawn as a graph, with the 20 Hz preset lit in blue">
  <img src="screenshots/bass-cut.png" width="49%" alt="B-Mode: a custom 6 dB bass cut at 60 Hz, shown in amber">
  <img src="screenshots/codec-per-site.png" width="49%" alt="Codec choice: Opus and AV1 picked, under the readout 'Your current browser settings.'">
  <img src="screenshots/with-lyte.png" width="49%" alt="With Lyte installed too: Purist shared, and the video codec menu greyed out on Lyte's AV1 pick">
</p>

## What it does

| Feature | YouTube | Spotify and other sites |
| --- | --- | --- |
| Purist: full digital level, nothing processed | Yes | Yes |
| Codec choice: every codec the site offers and the browser plays, including lossless, any of them forceable, kept per site (other sites stay on Auto) | Yes | Where the player asks the browser |
| Live readout: codec, bit rate, sample rate and bit depth, read from the stream | Yes | Yes |
| Signal path: source, volume, each effect and output on one wire, lit blue while BAE works on the sound, green under Purist | Yes | Yes |
| True level: what actually leaves the browser, with each effect's share; gain from -20 to +20 dB and Set to 0 dB | Yes | Yes |
| Bypass attenuation: full level, the site's normalization and volume slider ignored (starts off) | Yes | Yes |
| Audio output device picker | Where the browser allows | Where the browser allows |
| On-player display: codec, true level, speed and buffer, on the video | Yes | Yes |
| Tone: B-Mode bass, Harmonics (300B, 845, 6SN7, 12AU7, tape, vinyl), Saturator (experimental: three bands, each a saturator, tube, tape or vinyl, in stereo, mid or side), crossfeed, convolution with your own impulse response, in any order; clip guard | Yes | Untested |
| Presets: Tone's settings saved under a name, shared as a link that asks before adding them | Yes | Yes |
| Customize: speed 0.25x to 3x, with or without pitch correction; audio path (experimental) | Yes | Yes |

The toolbar icon turns green while Purist is on, amber while Harmonics is on, and blue while
bypass or another effect is changing the sound. BAE runs on YouTube and Spotify from install; on any other site, press
"Turn on for this site" in the popup (on Bandcamp that also asks for bcbits.com, where its audio streams from). With [Lyte](https://github.com/etaaudio/bae-lyte) installed too,
Purist is shared (switch it in either one and both follow), and codec picks combine per site:
whichever extension picked a codec applies, and where both did, Lyte's wins.

### Purist

One switch that supersedes everything that alters the sound: full digital level with the
player's volume slider ignored, normalization bypassed, speed at 1x, pitch untouched, no
added gain, no crossfeed and no bass lift. Set the listening volume on your amp or DAC.

### True attenuation

The Attenuation section's big number, and its green **Playing now** bar, show the level
that leaves the browser: the media element's volume, plus padded bits, minus B-Mode's headroom
(as many dB as its lift) and whatever clip guard is holding back. While an effect is on, each stage is
listed. Crossfeed has its own row: it leaves centred sound alone and turns sound panned to
one side down by 2.5 dB (light), 3.5 dB (medium) or 4.1 dB (strong). **Player asked** is the
level the site's player tried to set: your slider and any normalization.

### Presets

In the Presets card, name the current Tone settings and press Save. **Copy link** gives a link like
`https://bestaudioenhancer.com/p#v=1&n=Late+Night&tube=300b&td=3&xf=light`: anyone with BAE who
opens it gets a small BAE window naming the preset and what it does; Add and switch saves it and switches to it.
A link holds only the settings that differ from the defaults; convolution, gain, speed and the output
device stay out. `node test/preset.js` checks the format.

### Speed without the popup

| Action | Result |
| --- | --- |
| Option (Alt) + scroll over the video | Faster or slower, 0.05x per notch |
| Option (Alt) + Up / Down | Faster / slower |
| Option (Alt) + 0 | Back to 1x |

### Warnings

- **Purist and Bypass attenuation play at full level.** Turn your amp or DAC down before
  switching either on.
- **Padded bits will clip with clip guard off.** With it on, peaks are held under full
  scale by a limiter, which is audible when it works hard. Either way, gain above 0 dB
  can damage speakers, headphones and hearing.
  It is never saved and returns to 0 dB on every page load.
- **B-Mode lowers the overall level by as much as it lifts** (12 dB for the presets) so
  the bass lift has room below full scale. A cut lowers nothing. Turn your amp up to compensate, and back down before switching it off.
- **In Safari the experimental audio features have no effect on YouTube or Spotify.**
  Safari plays streamed video itself and passes no audio to the Web Audio engine (WebKit
  bugs 266922 and 256445), so padded bits, crossfeed, B-Mode and clip guard cannot change
  the sound there on the standard audio path. BAE detects this and says so, and leaves them
  out of the true level. An experimental alternative, Audio path: Rebuild, reads and decodes
  YouTube's AAC audio itself and plays it in step with the picture; it is untested.
  Everything else works in Safari.
- Padded bits, crossfeed and B-Mode route audio through the browser's audio engine, which may
  resample it. Reload the tab to return to the untouched path.

## Install

Allow the extension on each site you use it with.

### Safari (18.4 or later)

Temporary: Settings > Developer > Add Temporary Extension, pick this folder, then on the
site click the toolbar button, choose "Always Allow on This Website", and reload.

Permanent: `xcrun safari-web-extension-packager /path/to/this/folder`, then Run in Xcode
with your Apple ID as the signing team.

### Chrome, Edge, Brave (111 or later)

`chrome://extensions` > turn on Developer mode > Load unpacked > pick this folder.
Chrome shows a harmless warning about `browser_specific_settings`.

### Firefox (128 or later)

`about:debugging` > This Firefox > Load Temporary Add-on > pick `manifest.json`.
Removed when Firefox quits; a permanent install needs signing at addons.mozilla.org.

## How it works

| File | Runs in | Job |
| --- | --- | --- |
| `manifest.json` | n/a | Declares the scripts, the popup and the sites |
| `page.js` | The page's own JavaScript world | Steers codec choice, manages volume, speed, output and the audio engine |
| `background.js` | The extension's background | Colours the toolbar icon: green for Purist, amber for Harmonics, blue while something else changes the sound |
| `bridge.js` | The extension's isolated world | Passes settings to `page.js` and answers the popup |
| `popup.html`, `popup.js` | The toolbar popup | The controls and readouts |
| `preset.js` | The popup and `add-preset.js` | Turns Tone's settings into a share link and back, keeping only known settings in range |
| `share.js` | bestaudioenhancer.com/p (Firefox, Safari) | Hands a preset link to `background.js`; in Chrome the page sends it itself, so Chrome needs no access to the site |
| `add-preset.html`, `add-preset.js` | A small BAE window | Shows a link's preset by name and adds it only on Add and switch |

The extension collects no data and sends nothing anywhere. Its only request is for the start of the file or playlist the page is already playing, to read its format. It has no dependencies.

## Status

Tested in Chrome on YouTube, end to end in an automated browser, and by hand in Safari.
Expect rough edges on Spotify and in the experimental section.

## Releasing

Set `"version"` in `manifest.json` and add a section for it at the top of
[CHANGELOG.md](CHANGELOG.md), commit, then `git tag v3.6 && git push && git push origin v3.6`.
GitHub builds the three packages and attaches them to a Release, with that changelog
section as its notes. The release fails if the section is missing.

## Credits

Created by Thomas Lucio at ETA Audio LLC.

All code in this repository was written for this project. It contains no third-party code.
The following work informed the design:

- **abec2304**, whose "No YouTube Volume Normalization" userscripts showed that YouTube
  applies loudness normalization through the media element's volume. The idea of
  undoing it there comes from that work. No code from those scripts is used.
- **Crossfeed designs** by Benjamin Bauer (stereophonic-to-binaural network), Chu Moy
  and Jan Meier, and Boris Mikhaylov's bs2b library, which documents their cutoff and
  feed levels. The Light, Medium and Strong settings follow those published levels.
- **B-Mode** is a gentle first-order bass shelf of the kind found on high-end headphone
  amplifiers: a lift reaching 12 dB at 10, 20 or 40 Hz, or a custom shelf from a 12 dB
  cut to a 12 dB lift anywhere from 5 to 500 Hz.
- Developed with the assistance of Claude, by Anthropic.

YouTube and Spotify are trademarks of their respective owners. This project is not
affiliated with or endorsed by either.

## License

Copyright (C) 2026 ETA Audio LLC.

This project is licensed under the Mozilla Public License 2.0. You may use, modify and
distribute it, including as part of a larger work under other terms, provided that the
files covered by this license, and any changes you make to them, remain available under
the MPL. See the [LICENSE](LICENSE) file for the full text, or
https://mozilla.org/MPL/2.0/.
