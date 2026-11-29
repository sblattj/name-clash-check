# Changelog

## [0.1.0] - 2026-11-29

First npm release.

- Screens candidate names against live USPTO marks (by Nice class), App Store and Google Play
  titles, domains (RDAP and WHOIS via domainsweep), and GitHub, npm, PyPI and Bluesky names.
- Similar-name rules: spacing and case, small edit distance, sound-alike, a short ending, word
  containment, and a name with its words swapped.
- Runs on Node 20+ (`npx name-clash-check`) as well as Bun.
