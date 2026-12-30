import type { Fetcher, Hit, SourceResult } from "../types.ts";
import { githubAuth, OfflineCacheMiss } from "../http.ts";
import { compact, compareName } from "../similar.ts";
import { clean, nameForms } from "./sites.ts";

interface Repo {
  name: string;
  full: string;
  about: string;
  stars: number;
  pushed: string;
  url: string;
}

const API = "https://api.github.com/search/repositories";
/** GitHub refuses a query with more than five AND, OR or NOT. */
const TERMS = 6;
const READ = 100; // results a page
const PAGES = 3;
/** Endings a project's name gets for the part it holds, next to the product forms of nameForms. */
const PARTS = "cli ios android web website server desktop mobile".split(" ");

/** GitHub's limit for one query, in characters. */
const LONGEST_QUERY = 240;
const SCOPE = " in:name is:public";

/**
 * The searches for one name. GitHub finds "tapedeck" inside a longer word but not in "tape-deck",
 * so every place for a first break is asked as a phrase, twice. GitHub matches the last word of a
 * phrase by its start, so "mystic tap" finds mystic-tape-deck, wherever its later breaks are. But
 * after a word with a capital or a digit inside only whole words match: "linkedin scraper" finds
 * LinkedIn-Scraper, "linkedin scr" does not. So a name typed as three words or more is asked as
 * typed too. "-", "_" and "." make no difference to GitHub.
 */
export function projectQueries(name: string): string[] {
  const c = compact(name);
  if (!c) return [];
  const words = name.split(/[^\p{L}\p{M}\p{N}]+/u).map(compact).filter(Boolean);
  const phrases = words.length > 2 ? [`"${words.join(" ")}"`] : [];
  for (let i = 1; i < c.length; i++) {
    for (const rest of new Set([c.slice(i), c.slice(i, i + 3)])) phrases.push(`"${c.slice(0, i)} ${rest}"`);
  }
  const out: string[][] = [[c]];
  for (const term of phrases) {
    const last = out.at(-1)!;
    if (last.length < TERMS && [...last, term].join(" OR ").length + SCOPE.length <= LONGEST_QUERY) last.push(term);
    else out.push([term]);
  }
  return out.map((terms) => terms.join(" OR ") + SCOPE);
}

/**
 * Keep only the fields read here: a full page of results is about 500 KB. An answer in another
 * shape, or a partial one without a match, throws: it is then neither trusted nor saved.
 */
function slim(text: string, isExact: (name: string) => boolean): string {
  const d = JSON.parse(text) as { total_count?: unknown; incomplete_results?: unknown; items?: unknown };
  const s = (v: unknown, max = 200) => (typeof v === "string" ? clean(v, max) : "");
  if (!Array.isArray(d.items) || typeof d.incomplete_results !== "boolean" || !Number.isInteger(d.total_count) || Number(d.total_count) < 0) throw new Error("unexpected response shape");
  const items = d.items.map((r: Record<string, unknown> | null) => {
    if (!s(r?.name) || !s(r?.full_name)) throw new Error("unexpected response shape");
    return { name: s(r!.name), full: s(r!.full_name), about: s(r!.description), stars: Number(r!.stargazers_count) || 0, pushed: s(r!.pushed_at).slice(0, 10), url: s(r!.html_url, 300) };
  });
  if (d.incomplete_results && !items.some((r) => isExact(r.name))) throw new Error("GitHub returned only part of its results");
  return JSON.stringify({ total: d.total_count, incomplete: d.incomplete_results, items });
}

const describe = (r: Repo) => [r.about || "no description", `${r.stars} star${r.stars === 1 ? "" : "s"}`, r.pushed && `last push ${r.pushed}`].filter(Boolean).join("; ");

/**
 * Public GitHub projects with this name. A project counts when its name is the name itself or one
 * of the forms products use (get-NAME, NAME-app); others that hold or resemble the name are listed
 * only. Stars don't matter: a new project that does the same job has none yet.
 */
export async function checkProjects(name: string, fetcher: Fetcher): Promise<SourceResult> {
  const forms = [...nameForms(name), ...PARTS.map((p) => compact(name) + p)];
  const url = `https://github.com/search?type=repositories&q=${encodeURIComponent(`${compact(name)} in:name`)}`;
  const unknown = (why: string, hits: Hit[] = []): SourceResult => ({ source: "projects", status: "unknown", hits, url, summary: why });
  const queries = projectQueries(name);
  if (!queries.length) return unknown("the name has no letters a to z or digits to search for");
  const repos = new Map<string, Repo>();
  let failed = "";
  let unread = 0;
  let more = false;
  const named = (n: string) => forms.includes(compact(n));
  const isExact = (r: Repo) => named(r.name);
  for (const q of queries) {
    try {
      const read = new Set<string>(); // a row GitHub repeats on the next page is one row
      for (let page = 1; page <= PAGES; page++) {
        const res = await fetcher.request(
          { method: "GET", url: `${API}?per_page=${READ}&q=${encodeURIComponent(q)}${page > 1 ? `&page=${page}` : ""}`, headers: { Accept: "application/vnd.github+json", ...githubAuth() } },
          { transform: (t) => slim(t, named), transformId: "github-repos-v2" },
        );
        if (res.status === 403 || res.status === 429) throw new Error(`GitHub refused the search (HTTP ${res.status}, usually its rate limit)`);
        if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
        const d = JSON.parse(res.text) as { total: number; incomplete: boolean; items: Repo[] };
        if (d.incomplete) failed ||= "GitHub returned only part of its results";
        for (const r of d.items) { repos.set(r.full, r); read.add(r.full); }
        if (read.size >= d.total) break;
        if (d.items.some(isExact)) { more = true; break; } // one match settles it
        if (page === PAGES || !d.items.length) { unread += d.total - read.size; break; }
      }
    } catch (err) {
      if (err instanceof OfflineCacheMiss) throw err;
      failed ||= err instanceof Error ? err.message : String(err);
    }
  }
  const rank = (r: Repo) => (compact(r.name) === forms[0] ? 0 : isExact(r) ? 1 : 2);
  const hits = [...repos.values()]
    .map((r) => ({ r, kind: isExact(r) ? ("exact" as const) : compareName(name, r.name) ? ("near" as const) : null }))
    .filter((x) => x.kind)
    .sort((a, b) => rank(a.r) - rank(b.r) || b.r.stars - a.r.stars || b.r.pushed.localeCompare(a.r.pushed))
    .map(({ r, kind }): Hit => ({ kind: kind!, label: r.full, detail: describe(r), url: r.url }));
  const exact = hits.filter((h) => h.kind === "exact");
  if (exact.length) {
    return { source: "projects", status: "caution", hits, url, summary: `${more || failed ? "at least " : ""}${exact.length} public project(s) with this name, e.g. ${exact[0]!.label} (${exact[0]!.detail})` };
  }
  if (failed) return unknown(failed, hits);
  if (unread) return unknown(`GitHub has ${unread} more results than the ${repos.size} read, and none of those read has this exact name`, hits);
  return { source: "projects", status: "clear", hits, url, summary: `no public GitHub project with this name${hits.length ? ` (${hits.length} with a longer or similar one)` : ""}` };
}
