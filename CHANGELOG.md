# Changelog

Every BAE release in this repository, newest first. Each version has packages for
Chrome, Firefox and Safari on the [Releases](https://github.com/etaaudio/bae/releases)
page. Lyte, the minimal sibling, has [its own changelog](https://github.com/etaaudio/bae-lyte/blob/main/CHANGELOG.md).

## 5.4 (2026-12-25)

A new look, the same as BAE Player's on the Mac. The sound is the same.

### Changed
- **A new logo:** three bars in blue, coral and green, on white.
- **New colours, in light and dark.** White cards in light mode, dark grey in dark mode; BAE follows your system.
  Green still means Purist and blue still means BAE is working on the sound. Tone's effects are now coral instead of amber,
  in the panel and on the toolbar icon.

### Fixed
- **The toolbar icon shows when only the Saturator is on.** It used to look as if nothing was.
- **Convolution lets go of the old impulse response when you load another one.** It used to stay in memory until you
  reloaded the tab.

Tested: the automatic tests, and the panel in light and dark with example data. Not tested on real pages, or in Safari or Firefox.

## 5.3.2 (2026-12-23)

Drive changes the Saturator's sound, not its loudness, and changing it no longer makes the sound jump.

### Changed
- **The Saturator stays as loud at any Drive and Mix.** Soft, Hard, Asymmetric and Gentle used to get louder
  with Drive, by up to about 10 dB. **Your saved Saturator settings will sound quieter; the tone is the same.** Each curve
  gets a fixed level, worked out for music mastered to a usual -14 dBFS: there it holds within 1 dB. At
  +12 dB, music 10 dB quieter comes out up to 2 dB louder. The tube, tape and vinyl shapes are unchanged.

### Fixed
- **Moving Drive or Mix, or picking another shape, no longer makes the sound jump** while it plays.
- **Fades are smooth again.** With Harmonics or the Saturator off, BAE could wrongly decide that the browser can't
  fade, remember that, and change every setting in coarse steps from then on.

Tested in Chrome, not in Safari or Firefox, and not on a real amp.

## 5.3.1 (2026-12-23)

Makes BAE safer for amps. Update to this version if you use Harmonics or the Saturator.

### Fixed
- **Harmonics and the Saturator no longer send DC to your amp.** Curves that bend one way, Asymmetric most
  of all (the Saturator's Bass band starts on it), pushed the sound to one side: at +12 dB of drive on loud
  bass, DC at -15 dBFS, and tones below 20 Hz. An amp may switch off to protect itself. Both stages now take
  out everything below 20 Hz after their curves, and the clip guard leaves no DC either. Tested in Chrome,
  not on a real amp.

## 5.3 (2026-12-17)

The saturator becomes a three-band effect of its own, and Harmonics and the Saturator now sound the
same at any volume.

### Added
- **Saturator, in three bands.** Customize > Experimental > Saturator. Drag two handles to split the
  sound into Bass, Mid and Treble; each band gets its own shape, Drive (up to +12 dB; drag it or type
  a value) and Mix, with its harmonics drawn underneath. Shapes are the four saturators (Soft, Hard,
  Asymmetric, Gentle), Harmonics' tubes (300B, 845, 6SN7, 12AU7), Tape and Vinyl, or Off to leave the
  band clean. Stereo runs left and right through the bands; Mid only the centre of the stereo picture,
  Side only its edges, the rest passing clean. Switched on, it moves into Tone, after Harmonics, and
  runs alongside a tube; move it in Sound path like any other stage.
- **Side panel in Chrome.** Open in side panel, at the top of BAE, keeps it open beside the page while
  you browse; it follows the tab you're on.
- **Typed drive.** Harmonics' Drive takes a typed value as well as the slider.

### Changed
- **Harmonics and the Saturator work on the track as mastered.** Sound reaches BAE already turned down
  by the player's volume and the site's loudness normalization, so at everyday volumes the curves
  barely bent: Harmonics added far less than it showed, and the saturators mostly made things louder.
  They now drive the track at its own level and hand it back at yours, so they add what they show
  whatever the volume.
- **Harmonics is the six models again.** The saturators left it for the Saturator, and Custom (drag
  the bars) is gone. Drive now goes to +12 dB, for those who want the odd harmonics past +5.
- **Every Harmonics model starts at 1%.** Picking one sets its mix so the Total harmonic line reads 1%
  (the 300B at 40%, the 845 at 19%), a level you hear as warmth rather than distortion; a fresh
  install starts there too. Preset links keep their own settings, so shared links sound as before.
- **Speed is in Tone,** with a switch: off is 1×, on brings back the last speed you used. It used to
  sit in Customize.
- **Coming from 5.2.** A saturator that was on comes back as the Saturator, on, with its shape in Mid
  and Treble and the bass below its old high-pass clean; drive above +12 dB becomes +12. Harmonics goes
  back to the 300B. 5.2 preset links upgrade the same way, and a saved sound path gains the Saturator
  after Harmonics.

### Tests
- `test/harmonics.js` checks the Saturator's band settings, its curves (tube shapes included) and the
  upgrade from 5.2; `test/preset.js` checks its share links.

## 5.2.1 (2026-12-12)

### Changed
- **Preset links open in BAE's own window,** with the preset's name, what it does, and Add and switch or
  Cancel, instead of the browser's plain dialog.
- **Chrome no longer asks for access to bestaudioenhancer.com.** The link page now hands the link to BAE
  directly, so updating from 5.1 adds no permission and Chrome doesn't pause BAE. Firefox and Safari still
  pick links up with a script on that one page.

## 5.2 (2026-12-12)

### Added
- **Presets with share links.** Save Tone's settings under a name in the new Presets card, switch to any of them,
  and copy a link to send. Opening a link asks, by the preset's name, before adding it and switching to it.
- **Bandcamp effects in Safari.** Safari won't let extensions add the header Bandcamp's audio needs, so
  the effects heard silence there. With an effect on, BAE now fetches the track itself and plays a local
  copy the effects can hear; it takes over about a second into each track, from the same moment.
- **Embedded Bandcamp players.** Turning BAE on for a page with a Bandcamp player in it now asks for
  Bandcamp too, so the effects reach the player.

### Changed
- **No more clipping from the saturators.** With the high-pass, the saturators could push peaks over
  5 dB past full scale. Peak guard now allows for that, and adds a soft clip after its limiter that
  rounds off what the limiter lets through instead of clipping hard.
- **The codec card shows on YouTube only.**

### Tests
- `test/bandcamp.sh` opens `test/bandcamp.html`, which checks whether the effects can hear Bandcamp's
  audio in a browser, and whether BAE's local copy takes over where they can't.

## 5.1 (2026-12-02)

Uses far less memory in Safari when an effect is on during long YouTube listening.

| Memory BAE holds for playback with an effect on | 5.0 | 5.1 |
|---|---|---|
| During a 1-hour video | up to about 100 MB, and growing | under 5 MB |
| After 3 more videos | about 150 MB, and growing | under 1 MB |

Measured with a 60-minute YouTube-quality stream in BAE's own test (`test/store-bench.js`), which
runs the same code Safari uses outside a browser.

### Changed
- **Less memory over long listening.** BAE now keeps only the audio the player still holds, plus
  30 seconds either side, and lets go of each video's audio when the next one starts.
- **Bigger playback buffer.** BAE decodes 12 seconds ahead (was 6), with no extra delay before
  playback starts.
- **No more clicks when the sound restarts.** Seeking, pausing, changing quality in YouTube's
  settings or an ad starting used to cut the sound off mid-wave, which could squeak or click. It now
  fades out and back in over 15 ms.
- **Path statistics.** "Frames read" is now "Frames held", with a new "Player holds" row below it.
- **Fewer timers.** The on-video readout only runs where there is a video or audio playing.
- **Amber for Tone.** The toolbar icon turns amber while any Tone effect is on (B-Mode, Harmonics,
  crossfeed, convolution), and Lyte's icon follows. Green still means Purist; blue means bypass or
  gain.
- **Purist card shows what BAE is doing.** Just the name and the switch (the line under it is gone,
  in BAE and Lyte), coloured like the toolbar icon: green for Purist, amber and reading "Tone" while
  a Tone effect is on, blue otherwise.
- **Tone on the signal path.** Folded, Tone turns into your Tone settings in place. With effects on,
  each one on is a card of its own: its button turns that effect off and leaves the others on, and
  anywhere else opens Tone. With nothing on, one card shows what its button would bring back, the
  button beside the path; it slides onto the path as the effects come back. Open, effects that are off
  sit just off the path. The wire is amber only between two Tone effects that are on, and Tone's
  buttons are drawn like every other, only in amber.
- **Peak guard is in Output.** It moved from Customize to sit beside the output device. Same
  setting, same choices.

## 5.0 (2026-12-01)

### Changed
- **Codec notes match the website.** Under the readout: "Your current browser settings." The
  per-site line ("For youtube.com. Other sites stay on Auto.") is gone, and so is the line naming
  Lyte's codec pick: the menu Lyte has set is greyed out on its pick. Forced-codec warnings still show.

## 4.3.1 (2026-12-01)

The 300B, modelled from Western Electric's own data sheet, Set to 0 dB as one tile, Harmonics in amber, and a simpler Harmonics note.

### Changed
- **Harmonics glows amber.** Switched on, its card and button glow the old Valve's amber, brighter than
  the other cards, so the harmonics stage stands out; the signal path's wire stays blue into and out of it.
- **Set to 0 dB replaces Bypass attenuation.** One tile in Volume, drawn like the Purist card: blue while
  off, green while it holds the tab at full level (the site's turn-down and the player's volume slider made
  up for, every video, nothing processed). Under Purist, from BAE or Lyte, it shows green and locked. The
  Playing now bar follows it: blue, green at full level. Gain locks while it's on.
- **300B from its 1939 data sheet.** Harmonics' 300B now comes from Western Electric's original data
  sheet (V.T. Cat. 674) instead of one tube's test certificate: a triode model fitted to all six 300 V
  rows of the sheet's table (plate current, 2nd and 3rd harmonic at each load), followed along its
  3400-ohm row (300 V, -61 V, 60 mA, 5.6 W). At a full swing it gives a 2.5% 2nd and 0.57% 3rd
  harmonic, against the sheet's 3.2% and 0.63%.
- **One line under Harmonics.** It now reads "Total harmonic 11%, mostly the 3rd." The bars above it
  already show each harmonic.


## 4.3 (2026-12-01)

A saturator in Harmonics, and Clip guard is now Peak guard.

### Added
- **Saturator.** Harmonics > Model > Saturator: Soft (rounds peaks off, mostly 3rd harmonic), Hard
  (cuts them flat, every odd harmonic), Asymmetric (one side bends sooner, adding 2nd and 4th) and
  Gentle (a cubic curve with no hard edge). Drive goes to +24 dB, built into the curve so a full
  swing still comes out at full scale. High-pass (60 to 1,200 Hz, 150 to start, 12 dB per octave, always on)
  keeps the bass out of the saturator and adds it back clean, through a matching path so the two
  stay in time and sum back exactly. Mix blends it in.

### Changed
- **Harmonics in percent.** The graph and note give each harmonic as a share of the note it rides on
  (a 300B's 2nd is 1%, its 3rd 0.13%), plus their total, instead of dB below it.
- **Clip guard is now Peak guard.** Same job, same settings; "clip" now belongs to the Saturator.

## 4.2 (2026-12-01)

The same BAE in less code: about 480 fewer lines and 5,700 fewer words (15%), with nothing you use taken away.

### Changed
- **Shorter, cleaner code.** Dead code is gone (B-Mode's old Purist handling, unused CSS, branches no
  setting can reach), repeated code is merged into shared helpers (save and apply, the engine
  messages, settings reads, the notes an effect shows while it waits), the toolbar icon's colour is
  worked out in one place, and comments are a third shorter: the ones that only repeated the code are
  gone. Help texts are tighter: the six longest went from 591 words to 364, Crossfeed's from 132 to 91.

### Fixed
- **Toolbar icon errors.** The popup painted the toolbar icon itself, and closing it mid-paint left
  Chrome listing "Could not load action icon" errors; the background now paints it.
- **ResizeObserver warning.** The signal path's wire redraws on the next frame, which ends the
  "ResizeObserver loop completed with undelivered notifications" message.

## 4.1.2 (2026-12-01)

Safari plays YouTube through Rebuild by itself when an effect is on.

### Changed
- **Safari picks Rebuild for effects.** On Tap, Safari keeps YouTube's sound from the audio engine, so
  Tone effects and Convolution did nothing until Audio path was set to Rebuild by hand. Now, in Safari
  on YouTube, switching any of them on plays the page through Rebuild (reloading it once); your saved
  Audio path stays as it was, and Purist still plays through Tap. Chrome and other sites are unchanged.

## 4.1.1 (2026-12-01)

Purist lets go of the audio engine, and Crossfeed's drawing stays put when switched off.

### Fixed
- **Purist reloads the tab when it has to.** Once BAE's audio engine holds a video's sound, only a
  reload lets go of it, so turning Purist on now reloads the tab once (when it is in view) if the
  engine was attached or Audio path wasn't Tap. No new permissions.

### Changed
- **Crossfeed off keeps its shape.** Switched off, the Crossfeed drawing keeps the picked setting's
  stage in grey, and its button turns grey, instead of shrinking to two small boxes, so switching on
  and off only changes the colour.

## 4.1 (2026-12-01)

Harmonics: four real triodes from a 300B to a 12AU7, tape, vinyl, or your own. Crossfeed you can see, with Mono and Resistor modes.

### Added
- **Harmonics.** Tone > Harmonics adds the harmonics music picks up on its way through real
  equipment. Tubes: **300B** (a Western Electric 300B on its load line, from its test
  certificate), and from their RCA and other datasheets at their published operating points
  the **845** as a single-ended output tube and the **6SN7** and **12AU7** as preamp stages.
  **Tape** (saturation, mostly 3rd harmonic) and **Vinyl** (stylus tracing, mostly 2nd).
  **Custom** starts from the model you had and lets you move its 2nd to 6th harmonics yourself,
  adding up to 10 dB to each, in phase (bar up, to +10) or with its phase flipped (bar down, to -10).
  Drive, up to +5 dB, pushes the sound harder into the curve and takes the same gain back out
  after, so the level stays put while the character changes: gently driven it is mostly the
  levels shown; pushed past full level, the peaks round off and odd harmonics rise. Mix blends
  it with the original. The popup draws the 2nd to 6th harmonics as bars and says what it adds
  ("At full level: 2nd harmonic -40 dB, 3rd -58 dB, odd vs even -18 dB"). It is a step in
  Customize > Sound path, after B-Mode by default; pair it with a 300B impulse response under
  Convolution for the tone too.
- **Crossfeed, drawn.** The Crossfeed card shows where the sound sits: the recording's instruments
  as dots on a stage that opens out of your head as crossfeed grows. The delay sets its width (a real
  head delays sound by at most 630 µs; the Delay slider turns amber past that), the amount how far it
  leaves your head. Presets are now buttons (Light, Medium, Strong, Mono, Resistor, Custom), and
  moving any slider switches to Custom from where you were.
- **Mono crossfeed.** Both ears get the same mix of left and right, after Anatoly Likhnitsky's
  "Stereo or Mono".
- **Resistor crossfeed.** A resistor between the left and right wires, driven from the source's output
  impedance: Resistor 1 Ω to 1 MΩ (1 MΩ to start), Source 0.1 Ω to 1 kΩ. The card draws the circuit
  and the level each resistor value lets through; 1 MΩ from 1 Ω is -120 dB.

### Changed
- **Cards stay open.** Switching an effect off no longer folds its card.
- **Clip guard's note holds still.** It reads "On. Holding peaks back: -1.2 dB" with only the number
  changing, instead of swapping sentences and moving the panel up and down.
- **Purist plays through Tap.** Turning Purist on sets Audio path to Tap and locks it there, since
  Stream capture and Rebuild handle the sound themselves. A tab on another path reloads once to switch.
- **Audio path moved to Output.** It was alone under Customize > Experimental; it now sits under
  Device in the Output card, with its readout, and Output's summary names the path when it isn't Tap.
- **The website's colours and look.** BAE follows bestaudioenhancer.com: its dark palette
  (stone, cream and warm grey), monospace section labels, pill buttons and rounder cards, and
  one colour rule. Green means nothing is processed, Purist, and nothing else; blue means BAE
  is processing (active effects, a B-Mode boost, switches that are on); amber is a B-Mode cut
  and the tube's odd harmonics; red is a warning. Glows are faint, a 1.5 px halo. Each effect's
  round button now sits inside its card, by its name, with the signal path's wire running
  through them; under Purist, Source, Volume and Output glow green. Source and Output are always lit,
  blue or green under Purist; Volume is blue Volume turns green when bypassed (Bypass attenuation or Purist).
  Only the round button switches an effect; clicking its name folds or unfolds its card.
  Each stretch of the wire, seen only between cards, glows in the colour of the card it leaves,
  and a lit card glows too: blue processing, green bypassed or Purist. An effect that is off passes
  the signal through: its stretch of wire and a hollow ring on its button keep the incoming colour.
  The Purist card is drawn like Lyte's logo in its two modes: a solid green tile under Purist,
  solid blue otherwise, with a white switch.
- **A new layout.** Experimental is now **Tone**: B-Mode, Harmonics and Crossfeed, in the
  order the sound meets them, each with a switch on its left that opens its settings when on.
  Switched off, an effect keeps its settings for next time. Padded bits is now **Gain**, in
  Volume: it goes either way, from -20 to +20 dB, and Set to 0 dB brings the reading to full
  level in one step, with Bypass attenuation right under it. Tone lists its effects in sound
  path order, and Convolution joins it there while switched on. Purist hides Tone altogether.
  The panel reads as a signal path: a line from the source codec through Volume and Tone's
  effects to Output (the device picker), with a bubble for each that glows blue while that
  effect is on. Each effect is a card of its own on the line, and its bubble is its on/off button. Under Purist only Source, Volume and Output are left, all glowing. Speed, Convolution, Sound path, Clip
  guard (still the peak limiter by default) and Audio path (under Experimental) moved into
  **Customize**; Speed can be brought back into the
  main panel from there. Sound path now starts B-Mode, Harmonics, Crossfeed, Convolution, Gain,
  Clip guard. The readout on the video says Gain instead of Padded.
  The panel is wider (380 px), and every slider gets a full-width row of its own.
- **The codec is a line, not a section.** No heading: just what is playing (Opus · 48 kHz) and
  your pick (Auto, or the codec you chose). Click it for the details and the codec choices.
- **Attenuation is now Volume**, with 0 dB, full level, as the goal: the reading turns green
  there. The output device picker moved into it, so the separate Output section is gone.
- **Volume is calmer.** No more orange or red warning lines: one plain line under the meter says
  what is going on, and a small grey ! by Volume shows only when the level goes above 0 dB
  (hover for how to bring it back).
- **Loading an impulse response no longer switches convolution on.** It used to, on every
  site at once, so a test file could be heard everywhere by surprise. Load the file, then
  switch Convolution on.

### Good to know
- A Sound path order you set in 4.0.5 goes back to the default once, now that it has a sixth step.
- Harmonics runs 4x oversampled, which delays the sound by about 4 ms.
- How the tubes behave past grid 0 V (grid current) is modelled, not measured: real amps differ
  with their driver stage. The datasheet tubes are models fitted to their sheets (operating point,
  and for the 845 its rated 5% 2nd harmonic at full output), not measurements of real tubes.
- As with BAE's other experimental effects, Safari passes only silence to the audio engine
  on YouTube and Spotify, so Harmonics can't act there.

### Fixed
- **Dropdowns in Tone stay open.** The popup moved every Tone card back into place once a second,
  which closed any dropdown open in it, so Harmonics' Model list collapsed before you could pick.
- **Output device.** Choosing a device under Output now moves BAE's own sound there too. Before,
  only the video was switched, so with any effect on the sound stayed on the system output.

## 4.0.5 (2026-11-30)

Shape the sound your way: run your own impulse response, put BAE's effects in any order,
and set crossfeed by hand. All three live under Experimental and Customize.

### Added
- **Convolution with your own impulse response.** Load a mono or stereo WAV of up to
  10 seconds (Experimental > Load an impulse response): headphone or speaker correction such
  as an AutoEQ export, a room, or a reverb. You set the mix with the original sound, output
  trim (-24 to +12 dB), wet delay (0-50 ms), IR length (the tail is cut and faded, to save
  processing), channels (as in the file, left or right to both, or swapped) and level match.
  BAE refuses files it can't use and says why (too long, too many channels, not audio).
- **Effects in any order.** Customize > Sound path lists B-Mode, crossfeed, convolution,
  padded bits and clip guard. Drag them, or use the arrows, into the order you want; it
  applies at once. If clip guard isn't last, the popup names the effects after it that can clip.
- **Custom crossfeed.** Next to Light, Medium and Strong, Custom sets the amount (1-15 dB
  below the direct sound), the low-pass cutoff (300-2000 Hz) and the delay (100-700 µs).

### Good to know
- BAE ships no impulse responses; you bring your own. The file is stored in BAE on your
  device and never uploaded. To make room for larger files, BAE now asks for unlimited
  local storage, which browsers grant without a prompt.
- The file is picked in a small window of its own, because some browsers close a toolbar
  popup when a file picker opens.
- Moving an effect while music plays can make a brief click as the sound is rewired.
- As with BAE's other experimental effects, Safari passes only silence to the audio engine
  on YouTube and Spotify, so convolution can't act there.

## 4.0.4 (2026-11-30)

### Fixed
- **Two copies no longer break each other.** With two copies of BAE on (a store copy and a
  test copy, say), both wrote to the same page and both failed. The first copy now claims
  the page; the other stays out, and its popup says another copy is running.
- **Effects work on Bandcamp.** Bandcamp's audio comes from bcbits.com, which doesn't allow
  cross-origin reads, so the effects heard only silence. Turning BAE on for a Bandcamp site
  now also asks for bcbits.com, and BAE adds the missing header to those audio streams only.
  The popup now shows their codec, sample rate and bit rate too (MP3, 44.1 kHz, 128 kbps).
  A Bandcamp site you turned on before 4.0.4 asks once more. Without that permission, and
  in Safari (which can't change response headers), the music still plays, unprocessed;
  Safari still shows the codec and sample rate, read by the extension itself.

## 4.0.3 (2026-11-30)

### Fixed
- **A tab BAE can't reach says so.** After BAE is updated or turned on, tabs that were already
  open can't talk to the popup until they're reloaded. The popup used to show only dashes;
  it now says to reload the tab, in the Codec section where it can be seen.

## 4.0.2 (2026-11-30)

### Changed
- **BAE and Lyte share Purist.** With both installed, switching Purist in either one switches
  it in both, and the most recent switch wins. Lyte no longer stands by: codec picks combine
  per site, so whichever extension picked a codec applies, and where both did, Lyte's wins.
  BAE's codec menu shows a pick of Lyte's as Lyte's. Needs Lyte 4.0.3.
- **On-player Purist is one line:** "Purist 0 dB, full level" in place of separate
  Attenuation and Purist lines.

## 4.0.1 (2026-11-30)

### Fixed
- **Safari:** the panel scrolls again once a section is opened and it grows taller than
  the popover.

## 4.0 (2026-11-30)

BAE and Lyte now share version numbers, so this release follows 3.7.1 as 4.0.

### Changed
- **Codec choice is per site.** The codec menus now set the codec for the site you are on
  (the tab's site, also for players embedded in it). Every other site plays on Auto,
  and the menus still list what each site offers first, with any other codec the browser
  plays as a "(Force)" choice. Earlier single codec choices are not carried over:
  everything starts on Auto.

### Fixed
- **BAE and Lyte installed together.** If Lyte's page script loaded first, BAE's never
  ran, so B-Mode, crossfeed and padded bits did nothing, and Lyte's Purist switch turned
  on BAE's Purist. BAE now always runs on the page and owns the audio engine, and Lyte
  4.0 stands by wherever BAE runs. BAE's popup says when Lyte is installed.
- B-Mode's axis labels now clear the lens fully, so a lens near 100 Hz no longer half-covers
  the "100" label.

## 3.7 (2026-11-30)

### Changed
- **B-Mode is a graph.** The predicted shelf is drawn, with Off, 10, 20 and 40 Hz as
  toggles (the presets stay +12 dB). Click a curve to pick it, or drag the lenses on
  the Hz and dB axes, or the point, for your own shelf: 5 to 500 Hz, from a 12 dB lift to a 12 dB cut. A cut is
  amber and needs no headroom; past 100 Hz the shelf is red. A lift's headroom now
  matches its amount, so a +6 dB shelf costs 6 dB, not 12.
- **B-Mode under Purist** draws itself flat and blue to show it is bypassed. Changing
  B-Mode while Purist is on switches Purist off and plays the new shelf.
- **On-player display** settings moved into Customize.

### Known issues
- **Safari:** like the other experimental audio features, B-Mode can only reach YouTube's
  sound through Audio path: Rebuild, which is still untested; on Spotify it has no effect.

### Removed
- Scrolling over the speed readout or slider no longer changes the speed: it caught the
  scroll meant for the panel. Use the slider or the presets.

## 3.6.1 (2026-11-29)

### Changed
- **On-player Attenuation shows the true level**, the same figure as the popup: the
  video's volume plus padded bits, minus B-Mode's headroom and clip guard. It used to
  show only the site's normalization, so it could say "none" while playing well below
  full scale. It now shows on every site, and 3.6's separate Output line is folded
  into it.
- **Speed moved into Experimental**, at the bottom under its own heading. While
  Experimental is folded, its summary shows the speed when it isn't 1×. The Customize
  checkbox for a separate Speed section is gone.

## 3.6 (2026-11-29)

### Added
- **True attenuation.** The Attenuation section's big number is now the level that
  actually leaves the browser: the video's volume plus padded bits, minus B-Mode's
  headroom and whatever clip guard is holding back. While an effect is on, a breakdown
  lists each stage. Crossfeed gets its own row, because it leaves centred sound alone
  and turns sound panned to one side down by 2.5 to 4.1 dB. The green **Playing now**
  bar shows the same true level, so with effects on it can sit above or below your
  volume setting.
- An **Output** line in the on-player display, with the same true level, while an
  effect is running.
- **Safari support.** Safari skips the setting that runs BAE's page script inside the
  page, so in Safari `bridge.js` loads `page.js` into the page itself. Only the Safari
  package makes `page.js` web-accessible.

### Changed
- **Bypass attenuation plays at full level.** With it on, videos play at 100%: the
  site's loudness normalization and the player's volume slider are both ignored, and
  a full-level warning shows. Unlike Purist, speed and the experimental effects still
  work. (Before, bypass undid the normalization but still followed the slider.)
- **Bypass attenuation starts off.** It used to be on by default.
- **Lyte's look.** Every switch is a solid pill with a cut-out knob, like the toolbar
  icon. Purist is a rounded card that turns green when on. Each section is a rounded
  tile, and the menus, speed buttons and level bars have rounder corners.
- The middle level bar is now **Player asked**, and the Attenuation section talks about
  "the site" and "this video" instead of naming YouTube.

### Upgrading
- Bypass attenuation is switched off once for everyone updating, so nobody is suddenly
  at full level. Turn your amp or DAC down before switching it back on. Other settings
  are kept.

## 3.5 (2026-11-29)

### Changed
- **Asks only for YouTube and Spotify at install.** On any other site the popup shows
  **Turn on for this site**, which asks the browser for that one site, then reloads
  the tab with BAE running.
- The privacy policy uses Lyte's new name and says BAE runs on other sites only after
  you turn them on.

### Upgrading
- If you updated from 3.3 or 3.4, which ran on every site, you keep every site.

### Permissions
- Adds `scripting`, to run BAE on the sites you turn on, and `activeTab`, so the popup
  can see which site the current tab is on. Sites other than YouTube and Spotify are
  now optional, and granted one at a time.

## 3.4 (2026-11-27)

### Added
- The readout reads MP3 files (skipping the ID3 tag).
- When a player streams where the page can't see (a worker or another frame), the
  readout names the codec if only one is possible, marks it as likely, and measures
  the bit rate.
- The readout says where its figures came from: the stream, an HLS playlist, a file,
  or a best guess.

## 3.3.2 (2026-11-27)

### Changed
- BAE and Lyte share one privacy policy, the same text as
  [bestaudioenhancer.com/privacy](https://bestaudioenhancer.com/privacy).

## 3.3.1 (2026-11-27)

### Fixed
- The package now ships the updated privacy policy, which describes the one request
  BAE makes for the readout: fetching the start of the file or playlist the page is
  already playing, to read its format.

## 3.3 (2026-11-27)

### Added
- **Sample rate and bit depth.** The readout shows the codec, bit rate, sample rate
  and bit depth of the stream playing now. It reads them from the MP4 or WebM header
  segments, or from the first 64 KB of a plain file. Bit depth is shown for lossless
  codecs (FLAC, ALAC) only.
- **HLS streams.** In Safari, which plays `.m3u8` playlists itself, BAE reads the
  playlist and picks the version nearest the measured bit rate. Any player whose
  segments can't be seen still gets a measured bit rate.
- **Codec choice on every site.** The menus list every codec the site offers and the
  browser plays, found by watching the player and asking the browser directly, not
  from a fixed list. Any of them can be forced, and codecs the site didn't offer are
  marked (Force).

### Changed
- BAE runs on every site, so its settings apply in every tab. (3.5 narrowed this to
  YouTube and Spotify plus sites you turn on.)

### Permissions
- Host access widened from YouTube and Spotify to all sites.

## 3.2 (2026-11-26)

### Changed
- Padded bits is capped at +20 dB, down from +30 dB.

### Removed
- Scrolling over padded bits no longer changes the gain. Use the slider.

### Fixed
- The Safari app is ad-hoc signed, so Safari can load it with
  Develop > Allow Unsigned Extensions.

## 3.1 (2026-11-26)

### Changed
- Separate packages for Chrome, Firefox and Safari, each with only the manifest keys
  that browser uses, so none of them warns about the others'.

### Fixed
- The Safari app and its extension now have matching bundle IDs.

## 3.0 (2026-11-26)

First release in this repository. What BAE does:

- **Purist:** full digital level with the player's volume slider ignored,
  normalization bypassed, speed at 1x, pitch untouched, and no added gain, crossfeed
  or bass lift. Set your listening level on your amp or DAC.
- **Codec choice:** audio (Auto, AAC, Opus) and video (Auto, H.264, VP9, AV1) on
  YouTube.
- **Codec readout** on YouTube and Spotify.
- **Speed** from 0.25x to 3x, with or without pitch correction, from the popup or with
  Option (Alt) + scroll, Up, Down, and 0 to reset.
- **Output device:** send audio to a chosen device, such as a USB DAC, where the
  browser allows it.
- **Experimental:** padded bits (gain above 0 dB, up to +30 dB), crossfeed for
  headphones, B-Mode (a bass shelf, +12 dB at 10, 20 or 40 Hz), clip guard, and
  alternative audio paths for browsers that don't pass audio to extensions.
- A toolbar icon that turns green for Purist and blue while an effect is on.
- New extension icons. Site names removed from the description and privacy policy.
- Packages built from version tags instead of committed to the repository.
