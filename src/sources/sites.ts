import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { affixVariants } from "domainsweep";
import type { Hit, SiteLook, SiteLooker, SourceResult } from "../types.ts";
import { OfflineCacheMiss, type CacheMode } from "../http.ts";
import { compact, fold } from "../similar.ts";
import { attr, pageParts } from "../html.ts";
import { getPage, type PageResult } from "../page.ts";

/** Endings products live on: every form is looked up on these, and on the caller's own list. */
export const SITE_TLDS = ["com", "app", "io", "ai", "co", "dev"];

/**
 * Country and newer endings, for the exact name only: a product that got NAME.ch has no need for
 * a "get" in front. Endings that answer for every name (.ws, .ph, .vg) are left out on purpose.
 */
export const EXACT_TLDS = (
  "net org info biz me us uk co.uk ie de ch at li fr be nl lu eu it es pt se no dk fi is pl cz ee lt ro gr " +
  "ca com.au au nz co.nz in jp kr sg hk id br com.br mx cl co.za il ae tr " +
  "so to gg sh cc tv fm im ly la xyz tech tools software cloud online site store shop space world today life live one " +
  "team work studio design media digital agency group finance fit health care club games chat page pro plus link run fun"
).split(" ");

export interface SiteAddress {
  domain: string;
  /** The form in front of the dot: "name", "getname", "nameapp". */
  label: string;
}

/** The name, and getNAME, NAMEapp, ... : every way a product may write it. */
export function nameForms(name: string): string[] {
  const c = compact(name);
  return c ? [c, ...affixVariants(c).map((v) => v.name)] : [];
}

const LONGEST_LABEL = 63; // DNS allows no more

/** NAME on every ending, then getNAME, NAMEapp, ... on the main ones and the caller's. */
export function siteAddresses(name: string, tlds: string[]): SiteAddress[] {
  const [c, ...forms] = nameForms(name).filter((f) => f.length <= LONGEST_LABEL);
  if (!c) return [];
  const main = [...SITE_TLDS, ...tlds];
  const on = (label: string, endings: string[]) => [...new Set(endings)].map((tld) => ({ domain: `${label}.${tld}`, label }));
  return [...on(c, [...main, ...EXACT_TLDS]), ...forms.flatMap((f) => on(f, main))];
}

/* ---------------- reading a page ---------------- */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", middot: "·", reg: "", trade: "", copy: "", shy: "" };

/** Page text is outside data: decode it, drop control and invisible characters, clip it. */
export function clean(s: string, max: number): string {
  const t = s
    .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (all, hex, dec, named) => {
      if (named) return Object.hasOwn(ENTITIES, named.toLowerCase()) ? ENTITIES[named.toLowerCase()]! : all;
      const n = hex ? parseInt(hex, 16) : Number(dec);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    })
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ")
    .replace(/[\p{Cf}\p{Co}\p{Cs}]/gu, "")
    .trim();
  return t.length > max ? `${t.slice(0, max - 3).trimEnd()}...` : t;
}

function metaContent(metas: string[], key: string): string {
  const tag = metas.find((t) => (attr(t, "name") || attr(t, "property")).toLowerCase() === key);
  return tag ? attr(tag, "content") : "";
}

/**
 * The run of words in `text` that spells one of `forms` once joined, as the page writes it:
 * "TapeDeck" and "Tape Deck" both spell "tapedeck". With `asName`, prose does not count: the
 * match must be one word, or written as a name (every word starts with a capital or a digit).
 */
export function nameIn(text: string, forms: string[], asName = false): string {
  // Latin words, runs of other letters ("Tapedeckへ" is two), and "&", which names read as "and".
  // Lone accents fold to nothing: left in, a page full of them never fills a run and hangs us.
  const tokens = [...text.matchAll(/[\p{Script=Latin}\p{M}\p{N}]+|[^\P{L}\p{Script=Latin}]+|&/gu)].filter((t) => t[0] === "&" || fold(t[0]));
  const hit = spelled(text, tokens, forms, asName);
  if (hit || !text.includes("&")) return hit;
  // "H&M" is also typed "HM". "Tape & Deck", with spaces, is not "Tapedeck".
  return spelled(text, tokens.filter((t) => t[0] !== "&" || /^.?&(\s|$)|^\s&/.test(text.slice(Math.max(0, t.index - 1), t.index + 2))), forms, asName);
}

function spelled(text: string, tokens: RegExpExecArray[], forms: string[], asName: boolean): string {
  const longest = Math.max(0, ...forms.map((f) => f.length));
  for (let i = 0; i < tokens.length; i++) {
    let acc = "";
    for (let j = i; j < tokens.length && acc.length < longest; j++) {
      acc += tokens[j]![0] === "&" ? "and" : fold(tokens[j]![0]);
      if (tokens[j]![0] === "&" || !forms.includes(acc)) continue;
      const run = tokens.slice(i, j + 1);
      if (asName && run.length > 1 && !run.every((t) => /^([\p{Lu}\p{N}]|&$|and$)/u.test(t[0]))) continue;
      return text.slice(run[0]!.index, run.at(-1)!.index! + run.at(-1)![0].length);
    }
  }
  return "";
}

/** The name itself if the page writes it, else one of its longer forms ("GetTapedeck"). */
function written(text: string, name: string, asName = false): string {
  const forms = nameForms(name);
  return nameIn(text, forms.slice(0, 1), asName) || nameIn(text, forms.slice(1), asName);
}

const PARKING_HOST = /(^|\.)(sedo|sedoparking|dan|afternic|hugedomains|buydomains|bodis|parkingcrew|above|atom|squadhelp|brandbucket|undeveloped|domainmarket|parklogic|namebright|expireddomains|efty|brandpa|spaceship|domainnamesales|perfectdomain|saw)\.(com|net|co)$/i;
// Parked needs direct proof: the page says so about "this domain", or about its own address.
// "Our album is for sale" and "Get tapedeck.com on your phone" are what products say.
const FOR_SALE = /domain( name)?s? (is|may be|might be|could be) (available )?(for sale|for purchase|parked)|(buy|get|own|purchase) this (premium )?domain|this (web ?site|web ?page|domain)( name)? is (for sale|parked)|domain( name)? (is )?for sale|parked (free|domain)|inquire about this domain|domain( name)? (has been|was) (just )?(registered|parked)|page (has been|was) (just )?parked|future home of something|^(welcome to nginx|apache2? .*(default|test) page|index of \/|it works!?$|test page for|default web ?site page|iis windows)|web ?server'?s default page/i;
/** Right after the page's own address. */
const ADDRESS_FOR_SALE = /^["'”’»]?\s{0,3}((is|may be|might be|could be) (available )?(for sale|for purchase|parked)|(ist|steht) (zum verkauf|zu verkaufen)|zu verkaufen|est (à|a) vendre|est réservé(?!\s+[^\s|–\u2014-])|hier entsteht eine neue (internetpräsenz|web ?site|webseite|homepage)|est[áa] (en|à) venda?|en venta|à venda|(is )?te koop|is geregistreerd|(è )?in vendita|(jest )?na sprzedaż|продается|продаётся|(är )?till salu|(er )?til salg|(は)?販売中)/i;
/** "X.com te koop", or "X.com - te koop" with nothing after it: "X.com | En venta: casas" is a shop. */
function saysForSale(after: string): boolean {
  if (ADDRESS_FOR_SALE.test(after)) return true;
  const rest = after.replace(/^["'”’»]?\s{0,3}[-–\u2014|:,]\s{0,3}/, "");
  const m = rest === after ? null : rest.match(ADDRESS_FOR_SALE);
  return !!m && !/[\p{L}\p{N}]/u.test(rest.slice(m[0].length));
}
/** What a title says around its address when that is all it sells: "Buy X.com", "X.com - For Sale". */
const ONLY_FOR_SALE = /^[^\p{L}\p{N}]*(buy|(is )?for sale)[^\p{L}\p{N}]*$/iu;
const FOR_SALE_ELSEWHERE = /(domain|domäne|dominio|domínio|domein|domena|домен).{0,40}?(zum verkauf|zu verkaufen|à vendre|en venta|à venda|te koop|in vendita|na sprzedaż|продается|продаётся|till salu|til salg)/i;
/** Anywhere in the title, headline or text of a short page: a check, a wall or a wait, not a site. */
const NOT_THE_PAGE = /just a moment|one moment, please|please wait|nur einen moment|un instant|un momento|um momento|een moment|attention required|access (to this page )?(is |has been )?denied|forbidden|^\W*error( \d{3,4}\b|\W*$)|\bnot (a|an) (ro)?bot\b|\b(you are|you['’]re|are you) (a |an )?(human|robot|bot)|\b(security|bot|human|browser|captcha) (check|verification|challenge|checkpoint)|robot challenge|checking (if the site connection is secure|your browser)|pardon our interruption|ddos-guard|client challenge|unusual traffic|request unsuccessful|incapsula|enable (javascript|cookies)|javascript (is|must be) (required|disabled|enabled)|solve (the|this) captcha/i;
/** What is left of a title that says no more than its own address. */
const FILLER = /^(?:[^\p{L}\p{N}]|(?:home|homepage|page|welcome|to|index|startseite|willkommen|bei|auf|accueil|inicio|coming|soon|under|construction|website|web|site|official|the|of|this|domain parking|domain)(?![\p{L}\p{N}]))*$/iu;

/** Plain signs, per Nice class, that a page sells what the class covers. English pages only. */
const FIELD: Record<number, RegExp> = {
  9: /\b(software|apps?|download|ios|android|iphone|mac|windows|desktop|open[- ]source|browser extension)\b/gi,
  35: /\b(marketing|advertis\w+|crm|e-?commerce|online store|recruit\w+|leads|retail)\b/gi,
  36: /\b(bank\w*|payments?|insurance|invest\w*|loans?|mortgages?|finance\w*|financial)\b/gi,
  38: /\b(messaging|video calls?|voip|telecom\w*|broadcast\w*|streaming)\b/gi,
  41: /\b(courses?|class(?:es)?|training|workouts?|fitness|lessons?|coaching|education|students?|games?)\b/gi,
  42: /\b(software|saas|platform|api|cloud|dashboards?|integrations?|automat\w+|developers?|workflows?|ai|analytics)\b/gi,
  43: /\b(restaurants?|hotels?|catering|cafe|menu|reservations?|rooms)\b/gi,
  44: /\b(health|medical|clinics?|patients?|therap\w+|wellness|beauty|doctors?)\b/gi,
};

function fields(text: string): number[] {
  return Object.entries(FIELD)
    .filter(([, re]) => new Set([...text.matchAll(re)].map((m) => m[0].toLowerCase())).size >= 2)
    .map(([c]) => Number(c));
}

const LONGEST_TEXT = 200_000;

/** Turn a fetched page into the few facts the verdict needs. */
export function readPage(res: PageResult, a: SiteAddress, name: string): SiteLook {
  if (res.state !== "page") return res;
  if (res.status !== 200 && res.status !== 404 && res.status !== 410) return { state: "unanswered", detail: `HTTP ${res.status}` };
  const { title: rawTitle, h1: rawH1, metas, text } = pageParts(res.html);
  const meta = (key: string) => metaContent(metas, key);
  const [tab, shared] = [clean(rawTitle, 140), clean(meta("og:title"), 140)];
  const own = ownAddress(a, res.url);
  // A tab that shows only the address says less than the title made for sharing.
  const tabRest = tab.replace(own, " ");
  const title = !tab || (written(shared, name) && (!written(tab, name) || (!written(tabRest, name) && FILLER.test(tabRest)))) ? shared : tab;
  const siteName = clean(meta("og:site_name") || meta("application-name"), 80);
  const description = clean(meta("description") || meta("og:description"), 200);
  const h1 = clean(rawH1, 140);
  const all = clean(text, Infinity);
  const body = all.slice(0, LONGEST_TEXT);
  const host = new URL(res.url).hostname;

  const forSale = (page: string) => {
    const t = page.replace(/\b(a|an|any|your|every) (premium )?domain\b/gi, "it"); // "if a domain is for sale": about domains, not this one
    return FOR_SALE.test(t) || FOR_SALE_ELSEWHERE.test(t) || [...t.matchAll(own)].some((m) => saysForSale(t.slice(m.index + m[0].length, m.index + m[0].length + 100)));
  };
  const onlySale = (t: string) => t.replace(own, " ") !== t && ONLY_FOR_SALE.test(t.replace(own, " "));
  const parked =
    PARKING_HOST.test(host) || forSale(title) || forSale(h1) || onlySale(title) || onlySale(h1) || (body.length < 3000 && forSale(body)) ||
    (body.length < 200 && /location(\.href)?\s*=\s*["']\/lander|sedoparking|parkingcrew|bodis\.com|img1\.wsimg\.com\/parking/i.test(res.html));
  const look: Extract<SiteLook, { state: "page" }> = {
    state: "page",
    finalUrl: res.url,
    title, siteName, h1, description,
    // The address itself printed on the page says nothing about who uses the name.
    inBody: clean(written(plainText(body, own, name), name, true), 80),
    parked,
    classes: fields(`${title} ${description} ${h1} ${body.slice(0, 5000)}`),
    detail: `HTTP ${res.status}`,
  };
  if (parked || usesName(look, a, name)) return look;
  if (all.length > body.length) return { state: "unanswered", detail: "page is too long to read to the end" };

  // The name is not there. That only counts when we saw the page itself: a wall or a wait is not
  // it, and neither is a short page with scripts, which may fill in the rest once they run.
  const said = `${title} ${h1} ${body.length < 1500 ? body : ""}`;
  if (NOT_THE_PAGE.test(tab) || NOT_THE_PAGE.test(title) || NOT_THE_PAGE.test(h1) || NOT_THE_PAGE.test(said)) return { state: "unanswered", detail: `bot check or waiting page ("${(title || h1 || body).slice(0, 40)}")` };
  if (res.status !== 200 && (body.length >= 60 || /not found|404/i.test(said) || !/<script/i.test(res.html))) return look;
  if (body.length < 60 || (body.length < 600 && /<script/i.test(res.html))) return { state: "unanswered", detail: "page shows little or nothing without scripts" };
  return look;
}

/** Running text without this page's address or the name's other addresses, which are looked at themselves. */
function plainText(text: string, own: RegExp, name: string): string {
  const forms = nameForms(name);
  if (!forms.length) return text;
  const others = new RegExp(`(?<![a-z0-9-])(www\\.)?(${forms.join("|")})\\.(${[...SITE_TLDS, ...EXACT_TLDS].map((t) => t.replace(".", "\\.")).join("|")})(?![a-z0-9-])`, "gi");
  return text.replace(own, " ").replace(others, " ");
}

/** The address asked for and the one it ended on, as printed on a page. */
function ownAddress(a: SiteAddress, finalUrl: string): RegExp {
  const hosts = [a.domain, URL.canParse(finalUrl) ? new URL(finalUrl).hostname.replace(/^www\./, "") : a.domain];
  return new RegExp(`(?<![a-z0-9-])(www\\.)?(${hosts.map((h) => h.replace(/[^a-z0-9-]/gi, "\\$&")).join("|")})(?![a-z0-9-])`, "gi");
}

/** How a page uses the name, or "" when it does not. */
export function usesName(look: Extract<SiteLook, { state: "page" }>, a: SiteAddress, name: string): string {
  if (look.parked) return "";
  const own = ownAddress(a, look.finalUrl);
  for (const s of [look.siteName, look.title, look.h1]) {
    // "tapedeck.com - Home" says nothing; "Tapedeck.com: mixes for every week" is a brand.
    const rest = s.replace(own, " ");
    const hit = rest !== s && FILLER.test(rest) && !written(rest, name) ? "" : written(s, name);
    if (hit) return hit;
  }
  return written(plainText(look.description, own, name), name, true) || look.inBody;
}

/* ---------------- looking, with a cache ---------------- */

type Stored = Record<string, SiteLook & { savedAt: string }>;

/** A saved answer in the shape this version writes; anything else is asked again. */
function whole(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const x = e as Record<string, unknown>;
  if (typeof x.detail !== "string" || typeof x.savedAt !== "string") return false;
  if (x.state === "none" || x.state === "unanswered") return true;
  return x.state === "page" && URL.canParse(String(x.finalUrl)) && typeof x.parked === "boolean" && Array.isArray(x.classes) &&
    ["title", "siteName", "h1", "description", "inBody"].every((k) => typeof x[k] === "string");
}

function readStored(file: string): Stored {
  try {
    const all: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof all !== "object" || all === null || Array.isArray(all)) return {};
    return Object.fromEntries(Object.entries(all).filter(([, e]) => whole(e))) as Stored;
  } catch { return {}; }
}

/** Keeps what another run saved meanwhile, and never leaves half a file behind. */
function save(dir: string, file: string, known: Stored): void {
  try {
    mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    for (const [k, e] of Object.entries(readStored(file))) {
      if (!known[k] || Date.parse(e.savedAt) > Date.parse(known[k].savedAt)) known[k] = e;
    }
    writeFileSync(tmp, JSON.stringify(known, null, 1));
    renameSync(tmp, file);
  } catch { /* a cache that can't be written costs a second look next time, not this answer */ }
}

/**
 * Looks at one address and remembers the facts, one file per name in <cacheDir>/sites.
 * An address that did not answer is asked again next time, except offline, which replays it.
 */
export function cachedSiteLooker(cacheDir: string, mode: CacheMode, ttlMs = 24 * 3600 * 1000, get: (url: string) => Promise<PageResult> = getPage): SiteLooker {
  const files = new Map<string, Stored>();
  return {
    async look(domain, name) {
      const label = domain.slice(0, domain.indexOf("."));
      const dir = join(cacheDir, "sites");
      const file = join(dir, `${compact(name)}.json`);
      let known = files.get(file);
      if (!known) {
        known = readStored(file);
        files.set(file, known);
      }
      const hit = known[domain];
      if (hit && (mode === "offline" || (mode === "live" && hit.state !== "unanswered" && Date.now() - Date.parse(hit.savedAt) < ttlMs))) {
        const { savedAt: _, ...look } = hit;
        return look;
      }
      if (mode === "offline") throw new OfflineCacheMiss(`offline cache miss: site ${domain}`);
      const look = readPage(await fetchSite(domain, get), { domain, label }, name);
      known[domain] = { ...look, savedAt: new Date().toISOString() };
      save(dir, file, known);
      return look;
    },
  };
}

/** https first, then http; the bare host first, then www when the bare host has no site. */
export async function fetchSite(domain: string, get: (url: string) => Promise<PageResult>): Promise<PageResult> {
  let worst: PageResult = { state: "none", detail: "no address in DNS" };
  for (const host of [domain, `www.${domain}`]) {
    const secure = await get(`https://${host}/`);
    if (secure.state === "page") return secure;
    if (secure.state === "none" && secure.detail.includes("DNS")) continue;
    const plain = await get(`http://${host}/`);
    if (plain.state === "page") return plain;
    for (const r of [secure, plain]) if (r.state === "unanswered" && worst.state === "none") worst = r;
    if (worst.detail === "timed out") break; // a dead host: www would only cost another 20 seconds
  }
  return worst;
}

/* ---------------- the source ---------------- */

const LOOKS_AT_ONCE = 24;

export async function checkSites(name: string, tlds: string[], classes: number[], looker: SiteLooker): Promise<SourceResult> {
  const addresses = siteAddresses(name, tlds);
  const looks: { a: SiteAddress; look: SiteLook }[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: LOOKS_AT_ONCE }, async () => {
      while (next < addresses.length) {
        const i = next++;
        const a = addresses[i]!;
        try {
          looks[i] = { a, look: await looker.look(a.domain, name) };
        } catch (err) {
          if (err instanceof OfflineCacheMiss) throw err;
          looks[i] = { a, look: { state: "unanswered", detail: err instanceof Error ? err.message : String(err) } };
        }
      }
    }),
  );

  type Product = { hit: Hit; sameField: number[]; also: string[] };
  const products: Product[] = [];
  const others: Hit[] = [];
  const silent: Hit[] = [];
  const byHost = new Map<string, Product>();
  for (const { a, look } of looks) {
    const url = `https://${a.domain}/`;
    if (look.state === "unanswered") silent.push({ kind: "unanswered", label: a.domain, detail: `did not answer: ${look.detail}`, url });
    if (look.state !== "page") continue;
    const host = new URL(look.finalUrl || url).hostname.replace(/^www\./, "");
    const via = host === a.domain ? "" : ` (goes to ${host})`;
    const written = usesName(look, a, name);
    if (!written) {
      others.push({ kind: "other-site", label: `${a.domain}${via}`, detail: look.parked ? "for sale, parked or a default page" : `name not on the page: "${look.title.slice(0, 80)}"`, url });
      continue;
    }
    const known = byHost.get(host);
    if (known) {
      if (a.domain !== host) known.also.push(a.domain);
      continue;
    }
    const sameField = classes.filter((c) => look.classes.includes(c));
    const field = sameField.length ? `; looks like your field (class ${sameField.join(", ")})` : "";
    const product: Product = { hit: { kind: "exact", label: `${a.domain}${via}`, detail: `"${look.title || look.siteName || written}", written "${written}"${field}`, url }, sameField, also: [] };
    byHost.set(host, product);
    products.push(product);
  }
  // One site behind many addresses is one hit; the other addresses are named, not dropped.
  for (const { hit, also } of products) {
    if (also.length) hit.detail += `; also at ${also.slice(0, 5).join(", ")}${also.length > 5 ? ` and ${also.length - 5} more` : ""}`;
  }
  products.sort((x, y) => Number(y.sameField.length > 0) - Number(x.sameField.length > 0));

  const list = (hits: Hit[]) => hits.slice(0, 3).map((h) => `${h.label} ${h.detail}`).join("; ") + (hits.length > 3 ? `; also ${hits.slice(3, 23).map((h) => h.label).join(", ")}${hits.length > 23 ? ` and ${hits.length - 23} more` : ""}` : "");
  const c = compact(name);
  const main = new Set([...SITE_TLDS, ...tlds]);
  const forms = addresses.some((a) => a.label !== c) ? `; get${c}, ${c}app and other forms on ${main.size}` : "";
  const n = `${addresses.length} addresses (${c} on ${new Set([...main, ...EXACT_TLDS]).size} endings${forms})`;
  const open = silent.length ? `${silent.length} did not answer, open by hand: ${silent.slice(0, 5).map((h) => `${h.label} (${h.detail!.replace("did not answer: ", "")})`).join(", ")}${silent.length > 5 ? ", ..." : ""}` : "";
  const hits = [...products.map((p) => p.hit), ...silent, ...others];
  if (products.length) return { source: "sites", status: "caution", summary: `live site with this name: ${list(products.map((p) => p.hit))}${open ? `. ${open}` : ""}`, hits };
  if (!addresses.length) return { source: "sites", status: "unknown", summary: "the name has no letters or digits, or too many, to build an address from", hits };
  if (open) return { source: "sites", status: "unknown", summary: `${n}: ${open}`, hits };
  return { source: "sites", status: "clear", summary: `no live site with this name on ${n}`, hits };
}
