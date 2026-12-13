# BAE and Lyte privacy policy

Last updated: November 29, 2026

BAE (B-audio Enhancer) and Lyte are browser extensions published by ETA Audio LLC. This policy covers both. Lyte does a subset of what BAE does, so everything below applies to it too, except the parts about features it doesn't have.

## What they collect

**Nothing.** Neither extension collects, stores, transmits or sells any personal information or browsing data.

## What they store

Your own settings (in BAE: codec choice, Purist and normalization options, playback speed, pitch correction, crossfeed, B-Mode, clip guard, convolution and the impulse-response file you load for it, effect order, output device and display options; in Lyte: Purist and codec choice) are saved in your browser's local extension storage so they persist between sessions. They stay on your device. Removing the extension removes them.

## Network requests

Neither extension sends anything anywhere. There are no analytics, no advertising and no third-party code.

To show the sample rate and bit depth of what is playing, an extension may request the first part of the audio file or stream playlist the page is already playing, from the same address the page uses. Nothing about you is added to that request, and what comes back is only read for its format and then discarded.

## Sites they run on

Both extensions run on YouTube and Spotify from install. They run on any other website only after you turn them on for it from the extension's popup and approve your browser's prompt for that site; you can take that back at any time in your browser's extension settings. On each page they run on, they read which audio and video formats the player asks for and uses, and adjust its volume (and in BAE, its speed, audio processing and output device). They do not read any other page content.

Preset links open from one page of BAE's website, bestaudioenhancer.com/p. In Chrome, that page hands the link to BAE directly, so BAE needs no access to the site; in Firefox and Safari, BAE runs a small script on that one page to pick the link up. Either way BAE reads the preset from the link itself (the part after #, which your browser doesn't send to the website), shows it in its own window, and adds it only if you choose to. It is saved in your browser. Nothing is sent anywhere.

## Microphone prompt (BAE only)

If you use "Show my output devices", your browser asks for microphone access on that site, because browsers only list audio outputs for sites allowed to use the microphone. BAE switches the microphone off again immediately and never records or listens.

## Contact

Questions: open an issue at https://github.com/etaaudio/bae/issues (BAE) or https://github.com/etaaudio/bae-lyte/issues (Lyte). This policy is also published at https://bestaudioenhancer.com/privacy.
