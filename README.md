# name-clash-check

Before you pick a name, see who already has it. Give it candidate names; for each one it checks:

- **US trademarks**: live marks in the Nice classes you choose (default 9, 41, 42, 44 for a
  fitness or software app), identical and similar (case, spacing, one or two letters off,
  sound-alike), plus identical marks in any other class.
- **App Store and Google Play**: apps already using the name, or a close title.
- **Live sites on the addresses products really use**: `NAME`, `getNAME`, `NAMEapp`, `tryNAME`,
  `useNAME`, `joinNAME`, `NAMEhq` and the other common forms on `.com .app .io .ai .co .dev` plus
  your `--tlds`, and the exact name on 97 more country and newer endings (`.ch`, `.co.uk`,
  `.so`, `.me`, ...). Each address that exists is opened to see whether a product lives there.
- **GitHub projects**: public projects with the name, however new, with their one-line
  description. It is found however it is spelled (`tape-deck`, `TapeDeck`; the few limits are below), and
  `get-NAME` or `NAME-app` count too.
- **Domains**: `.com`, `.app`, `.fit`, `.co` by default (RDAP, then WHOIS, via
  [domainsweep](https://www.npmjs.com/package/domainsweep)).
- **Names and handles**: GitHub, npm, PyPI, Bluesky. Instagram, X and TikTok need a login to
  check, so you get a link to check by hand instead of a guess.

Each name gets one verdict:

| verdict | means |
|---|---|
| **blocked** | an identical live US mark in your classes |
| **caution** | a similar live mark, an identical mark in other classes, a store app with this name or a close one, a live site or a public GitHub project using the name, or a check that did not answer |
| **clear** | every check that ran answered, with nothing close: no mark, no store app, no live site on the addresses checked, no GitHub project |

A source that fails (error, rate limit, a page it can't read) is reported as `unknown`, never
as free, and the reasons name it: `not checked: GitHub projects, ...`. A name with any unanswered
check can't come out clear. A taken domain or handle is shown but does not change the verdict.

**This is a screening, not legal clearance.** It reads public search systems. It can miss
marks, unregistered (common-law) use, state registrations and non-US filings. Ask a trademark
attorney before you file or launch.

## Use

```bash
npx name-clash-check "Rocket Ledger" Mindbodi Nike          # or: bunx name-clash-check ...
npx name-clash-check --file names.txt --html report.html --json report.json
npx name-clash-check --classes 9,42 --tlds com,io,dev MyName
```

Needs Node 20+ or Bun. From a clone instead:

```bash
git clone https://github.com/sblattj/name-clash-check && cd name-clash-check
bun install
bun src/cli.ts "Rocket Ledger"
```

Options: `--classes`, `--tlds`, `--file`, `--json <path|->`, `--html <path>`, `--title`,
`--skip uspto,appstore,play,sites,projects,handles,domains,github,npm,pypi,bluesky`, `--cache <dir>`,
`--offline`, `--refresh`, `--version`. Run `name-clash-check --help` for details.

Responses are cached in `~/.cache/name-clash-check` (7 days for HTTP, 1 day for domains and sites), so a
second run is instant and light on the services. Set `GITHUB_TOKEN` to lift GitHub's limits for
anonymous use: 60 user lookups an hour and 10 searches a minute.

## Sources, and what is free and keyless

| source | how | key? |
|---|---|---|
| USPTO marks | the JSON backend behind the public [Trademark Search](https://tmsearch.uspto.gov) page | none |
| App Store | [iTunes Search API](https://performance-partners.apple.com/search-api) | none |
| Google Play | the public search page, which `play.google.com/robots.txt` allows; results parsed from its embedded data | none (best effort) |
| live sites | DNS, then one to four plain page requests per address that exists; the forms come from domainsweep | none |
| domains | RDAP via the [IANA bootstrap](https://data.iana.org/rdap/dns.json), WHOIS port 43 where a TLD has no RDAP | none |
| GitHub projects | the [repository search](https://docs.github.com/en/rest/search/search#search-repositories), project names only, two to five searches for a name of 6 to 15 letters, up to three pages each | none (10/minute), optional token |
| GitHub user name | `api.github.com/users/<name>` (users and orgs); the public profile page when that is refused | none (60/hour), optional token |
| npm, PyPI | `registry.npmjs.org/<name>`, `pypi.org/pypi/<name>/json` | none |
| Bluesky | `com.atproto.identity.resolveHandle` on the public AppView | none |

Notes on USPTO:

- The search backend has no published SLA and has moved before (the old `/api-v1-0-0/` path
  now returns 405). If it moves again, the tool reports `unknown`.
- The USPTO [terms of use](https://www.uspto.gov/terms-use-uspto-websites) say the online
  databases are not meant for bulk downloads, and that unusually high access volume can get an
  IP blocked. This tool makes two searches per name, at least 2 seconds apart, and caches them.
  For bulk work, use the [trademark bulk data](https://www.uspto.gov/trademarks/apply/check-status-view-documents/trademark-bulk-data)
  products instead.
- The [TSDR API](https://developer.uspto.gov/api-catalog) (case status and documents) now
  needs a free API key from a USPTO account, so this tool does not use it.

Rate limits: at least 2 s between USPTO requests, 3 s for iTunes (Apple documents about 20
calls a minute), 2.5 s for Play, and for
GitHub 1 s, or 6.5 s between project searches (2.2 s with a token). Requests that get 429 or 5xx back off and
retry, and are never cached.

## How a live site is judged

A new product often sits on `getNAME.com` long before it shows up in a store or a web search, so
"the .com is taken" is not enough: the tool opens the page. It reads the title, site name,
headline, description and text, and looks for the name as one word, as separate words, or as the
whole form ("GetName"). In running text it counts as one word in any case, or as separate words
that start with a capital.

| the page | counts as |
|---|---|
| uses the name | a live product: **caution**, with the address, the title and the spelling. If its words match your Nice classes it says "looks like your field" (English pages only; no such note does not mean another field) |
| is for sale, parked, or a server's default page | taken, not a clash |
| is live but never uses the name | listed in the JSON and HTML reports, not a clash |
| answers 403, 429 or 5xx, shows a bot check or a wait, times out, can't be decoded, or does not name you and is so short that its scripts may fill in the rest | **not answered**: the name can't be clear, and the address is listed for you to open |
| does not exist in DNS | no site |

Limits: a product on another form, on an ending outside the list, on `getNAME.ch` (forms are only
looked up on the main endings and your `--tlds`), or a page that spells the name only in a
picture or after its first 512 KB is not found. "No live site" always comes with the number of
addresses checked.

The pages belong to strangers, so a request goes only to public addresses on ports 80 and 443
(redirects included, and the connection uses the very address that was checked), runs no scripts,
and stops after 5 redirects, 10 seconds or 512 KB (2 MB once unpacked). Page text in the reports
is clipped and escaped; treat it as untrusted if you feed the JSON to another program.

Expect about 220 addresses looked up in DNS per name, with `www.` tried where the bare name has no
address, and one to four page requests for each that exists (https, http, then `www.`), 24 at a
time: some 10 seconds for a made-up word, half a minute for a common one. `--skip sites` turns
this off, and the report then says so.

## How a GitHub project is judged

A public project counts when its name is your name, or one of the forms products use
(`get-NAME`, `NAME-app`, `NAME-cli`, `NAME-ios`, ...), whatever its stars: a new project that does
the same job as yours has none yet. The reason shows one, your exact name first and then by stars,
with its description and last push, so you can judge it; the JSON and HTML reports have the rest. Longer and
similar names are listed there too, but are not a clash. If GitHub refuses the search or has more
results than were read and none of those is a match, the name can't be clear.

Not found: a name broken twice with a middle part of one or two letters (`go-2-market` for
"Go2market"), a name you typed as one or two words that is broken twice after a first word with a
capital or a digit inside (`LinkedIn-Scraper-Pro` for "Linkedinscraperpro", `web3-tape-deck` for
"Web3tapedeck"; type it as separate words to find those), a project that uses the name only in its description or README, private projects, forks,
and projects on GitLab, Codeberg and other hosts.

## How "similar" is decided

The USPTO query asks for the spaced and joined spellings as phrases, the phonetic field, a
prefix and a fuzzy match, filtered to live marks in your classes. The field names follow the
query the search page builds, as documented in the MIT-licensed
[foreverworks/mcps trademarks server](https://github.com/foreverworks/mcps/tree/main/servers/trademarks).
Each returned mark is then compared locally (`src/similar.ts`):

- **exact**: identical once case, spaces and punctuation are dropped (`&` reads as "and").
- **near**: within 1 edit (2 for names of 8+ letters), the same Double Metaphone sound, or the
  mark contains the name as whole words (`NIKE AIR` for "Nike").

Store titles use the same comparison. An app titled "Name: tagline" counts as an exact use.

## Tests

`bun test` runs offline against recorded responses in `test/fixtures/http`. An unrecorded
request is an error, so the tests can't reach the network. The controls go through the real
CLI: `Nike` must come back **blocked**, a made-up word **clear**, `Mindbodi` **caution**
(one letter from a fitness software mark), and `BodyMindHub` **caution** (MINDBODY with its
words swapped). Re-record with `bun run record`.

## Prior art

- [namae](https://github.com/uetchy/namae): a web app across many registries and stores; the
  Play parsing idea comes from it. No trademark search.
- [calldibs](https://github.com/avigoldman/dibs): a CLI with many platforms; the trademark check
  is a manual link.
- [Namera](https://github.com/solozerolabs/Namera): a Python CLI; trademark lookups go to a
  hosted database and come back taken/available, without classes.
- [foreverworks trademarks MCP](https://github.com/foreverworks/mcps/tree/main/servers/trademarks):
  thorough USPTO and EUIPO search for AI assistants; covers trademarks only.

## License

MIT
