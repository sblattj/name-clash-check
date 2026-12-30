# Changelog

## [Unreleased]

## [0.2.0] - 2026-12-30

### Added

- Live sites: `NAME`, `getNAME`, `NAMEapp`, `tryNAME` and the other forms products use are looked
  up on `.com .app .io .ai .co .dev` plus `--tlds`, the exact name also on 97 country and
  newer endings (`.ch`, `.co.uk`, `.so`, ...), and each address that exists is opened. A
  page that uses the name makes it `caution`, with the address and title; the report says when the
  page looks like your Nice classes. For-sale and parked pages do not count. Before, only the
  exact name was checked, and only for "taken or free", so a live product on `getNAME.com` was
  missed. `--skip sites` turns it off.
- GitHub projects: a public project with the name (`tape-deck`, `TapeDeck`, `get-tapedeck`, ...)
  makes it `caution`, with its description, stars and last push. Before, GitHub was only asked
  whether a user or organization has the name. `--skip projects` turns it off.

### Changed

- Any check that did not answer now makes a name `caution`, never `clear`, and is a reason by
  name: `not checked: Google Play, ...`. Before, only an unanswered trademark check did.
- `clear` says how many addresses were checked.
- Needs domainsweep 0.3.0.

### Fixed

- Accented letters are read without the accent ("Café Zen" is looked up as `cafezen`, not
  `cafzen`), in every source.
- The HTML report has every hit, past the first six behind "more".
- Google Play: a search Play answers with its own "No results" page is now `clear` (no apps)
  instead of `unknown`. A page with neither results nor that text stays `unknown`. (#1)

## [0.1.0] - 2026-11-29

First npm release.

- Screens candidate names against live USPTO marks (by Nice class), App Store and Google Play
  titles, domains (RDAP and WHOIS via domainsweep), and GitHub, npm, PyPI and Bluesky names.
- Similar-name rules: spacing and case, small edit distance, sound-alike, a short ending, word
  containment, and a name with its words swapped.
- Runs on Node 20+ (`npx name-clash-check`) as well as Bun.
