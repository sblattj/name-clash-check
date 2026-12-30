import type { DomainRow, HandleRow, SourceResult, Verdict } from "./types.ts";

const LABEL: Record<string, string> = { uspto: "USPTO", appstore: "App Store", play: "Google Play", sites: "Live sites", projects: "GitHub projects" };
const HANDLE: Record<string, string> = { github: "GitHub user name", npm: "npm", pypi: "PyPI", bluesky: "Bluesky" };

/**
 * Combine per-source results into one call.
 * blocked: an identical live US mark in the chosen classes.
 * caution: a similar mark, an identical mark in other classes, an app already using the name
 *          or something close, a live site or a public GitHub project using it, or a check that did not answer.
 * clear:   every check answered, with nothing close. A taken domain or handle is reported, not a
 *          clash; one that did not answer still means not every check answered.
 */
export function decide(sources: SourceResult[], handles: HandleRow[] = [], domains: DomainRow[] = []): { verdict: Verdict; reasons: string[] } {
  const reasons: string[] = [];
  const tm = sources.find((s) => s.source === "uspto");
  let verdict: Verdict = "clear";
  const bump = (v: Verdict) => {
    const rank = { clear: 0, caution: 1, blocked: 2 } as const;
    if (rank[v] > rank[verdict]) verdict = v;
  };
  if (!tm || tm.status === "unknown") {
    bump("caution");
    reasons.push(`not checked: USPTO trademarks, ${tm?.summary ?? "skipped"}`);
  } else if (tm.status === "blocked") {
    bump("blocked");
    reasons.push(`USPTO: ${tm.summary}`);
  } else if (tm.status === "caution") {
    bump("caution");
    reasons.push(`USPTO: ${tm.summary}`);
  }
  for (const s of sources) {
    if (s.source === "uspto") continue;
    const label = LABEL[s.source] ?? s.source;
    if (s.status === "blocked" || s.status === "caution") {
      bump("caution");
      reasons.push(`${label}: ${s.summary}`);
    } else if (s.status === "unknown") {
      bump("caution");
      reasons.push(`${s.source === "sites" ? "not fully checked" : "not checked"}: ${label}, ${s.summary}`);
    }
  }
  for (const r of [...handles.map((h) => ({ what: HANDLE[h.platform] ?? h.platform, ...h })), ...domains.map((d) => ({ what: d.domain, ...d }))]) {
    if (r.status !== "unknown") continue;
    bump("caution");
    reasons.push(`not checked: ${r.what}, ${r.detail}`);
  }
  if (verdict === "clear" && !reasons.length) {
    const stores = sources.some((s) => s.source === "appstore" || s.source === "play");
    reasons.push(`no identical or similar live US marks in the chosen classes${stores ? ", and no store app with this name" : ""}`);
  }
  if (verdict === "clear") reasons.push(...sources.filter((s) => s.source === "sites" || s.source === "projects").map((s) => s.summary));
  return { verdict, reasons };
}
