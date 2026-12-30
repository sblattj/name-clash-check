import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkName } from "../src/check.ts";
import { checkProjects, projectQueries } from "../src/sources/projects.ts";
import { CachedFetcher, DEFAULT_MIN_INTERVAL_MS, githubAuth, OfflineCacheMiss } from "../src/http.ts";
import { checkHandles } from "../src/sources/handles.ts";
import { decide } from "../src/verdict.ts";
import type { CheckOptions, Fetcher, HandleRow } from "../src/types.ts";

const repo = (full_name: string, extra: object = {}) => ({ name: full_name.split("/")[1]!, full_name, description: "Reminders for small shops", stargazers_count: 0, pushed_at: "2026-01-02T03:04:05Z", html_url: `https://github.com/${full_name}`, ...extra });
/** GitHub answering with these projects; the real fetcher runs `transform` on a 2xx body. */
const github = (items: object[], extra: object = {}, status = 200): Fetcher & { asked: string[] } => {
  const asked: string[] = [];
  return {
    asked,
    async request(req, opts) {
      asked.push(new URL(req.url).searchParams.get("q") ?? "");
      const text = JSON.stringify({ total_count: items.length, incomplete_results: false, items, ...extra });
      return { status, text: status === 200 ? opts!.transform!(text) : text };
    },
  };
};

/**
 * GitHub's name search as observed: a word is found inside a word; a phrase needs whole words in a
 * row. The last one also matches by its start, but not after a word like "LinkedIn", with a
 * capital or a digit inside: "linkedin scr" misses LinkedIn-Scraper, "linkedin scraper" finds it.
 */
const search = (items: { name: string }[]): Fetcher & { asked: string[] } => {
  const asked: string[] = [];
  const has = (name: string, term: string) => {
    const parts = name.split(/[^A-Za-z0-9]+/);
    const split = name.replace(/([a-z])([A-Z0-9])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/);
    const t = term.replaceAll('"', "").split(" ");
    if (t.length === 1) return name.toLowerCase().includes(t[0]!);
    const starts = split.some((_, i) => t.every((x, j) => (j < t.length - 1 ? split[i + j] === x : split[i + j]?.startsWith(x))));
    return starts || parts.some((_, i) => t.every((x, j) => parts[i + j]?.toLowerCase() === x));
  };
  return {
    asked,
    async request(req, o) {
      const q = new URL(req.url).searchParams.get("q")!;
      asked.push(q);
      const found = items.filter((r) => q.replace(" in:name is:public", "").split(" OR ").some((t) => has(r.name, t)));
      return { status: 200, text: o!.transform!(JSON.stringify({ total_count: found.length, incomplete_results: false, items: found })) };
    },
  };
};

describe("GitHub projects", () => {
  test("a project with no stars makes the name caution, with its owner, description and last push", async () => {
    const r = await checkProjects("Zqxvbloomtrak", github([repo("someone/zqxvbloomtrak")]));
    expect(r.status).toBe("caution");
    for (const s of ["someone/zqxvbloomtrak", "Reminders for small shops", "0 stars", "2026-01-02"]) expect(r.summary).toContain(s);
  });
  test("spaces, hyphens, capitals and product forms are the same name", async () => {
    for (const n of ["zqxv-bloomtrak", "Zqxv_Bloomtrak", "ZQXVBLOOMTRAK", "zqxv.bloom.trak", "get-zqxvbloomtrak", "ZqxvBloomtrakApp", "zqxvbloomtrak-ios"]) {
      expect([n, (await checkProjects("Zqxvbloomtrak", search([repo(`a/${n}`)]))).status]).toEqual([n, "caution"]);
      expect([n, (await checkProjects("zqxv bloomtrak", search([repo(`a/${n}`)]))).status]).toEqual([n, "caution"]);
    }
  });
  test("the name itself comes before a longer form with more stars, and a bot for it is not the name", async () => {
    const r = await checkProjects("Zqxvbloomtrak", github([repo("a/zqxvbloomtrak-ios", { stargazers_count: 9 }), repo("a/zqxvbloomtrak-bot", { stargazers_count: 99 }), repo("b/Zqxv-Bloomtrak")]));
    expect(r.hits.map((h) => [h.kind, h.label])).toEqual([["exact", "b/Zqxv-Bloomtrak"], ["exact", "a/zqxvbloomtrak-ios"], ["near", "a/zqxvbloomtrak-bot"]]);
  });
  test("every place for a first break is asked, however it was typed, six terms a query", () => {
expect(projectQueries("Tapedeck")).toEqual([
      'tapedeck OR "t apedeck" OR "t ape" OR "ta pedeck" OR "ta ped" OR "tap edeck" in:name is:public',
      '"tap ede" OR "tape deck" OR "tape dec" OR "taped eck" OR "tapede ck" OR "tapedec k" in:name is:public',
    ]);
    for (const n of ["Tape Deck", "Tape-Deck", "TapeDeck"]) expect(projectQueries(n)).toEqual(projectQueries("Tapedeck"));
    const long = projectQueries("Zqxvbloomtrak");
    expect(long.length).toBe(4);
    expect(projectQueries("a".repeat(60)).every((q) => q.length < 256)).toBe(true); // GitHub's limit
    for (const q of long) expect(q.split(" OR ").length).toBeLessThanOrEqual(6);
  });
  test("a name in three parts is found however it was typed, and short parts too", async () => {
    for (const [name, there] of [["Mystictapedeck", "mystic-tape-deck"], ["Mystic Tapedeck", "mystic-tape-deck"], ["Tape Deck Pro", "tapedeck-pro"], ["Tape Deck Pro", "tape-deckpro"], ["Playup", "play-up"], ["Gopro", "go_pro"], ["Mytape", "my_tape"], ["Linkedinscraper", "LinkedIn-Scraper"], ["Mytapedeck", "mY-TapeDeck"], ["Web3deck", "web3-deck"], ["Web3 Tape Deck", "web3-tape-deck"]] as const) {
      expect([name, there, (await checkProjects(name, search([repo(`a/${there}`)]))).status]).toEqual([name, there, "caution"]);
    }
  });
  test("an answer in an odd shape is unknown, and so is one that repeats rows instead of giving the rest", async () => {
    const odd: [string, object[], object][] = [
      ["empty row", [{}], {}], ["no name", [{ full_name: "a/zqxvbloomtrak" }], {}],
      ["incomplete missing", [], { incomplete_results: undefined }], ["negative total", [], { total_count: -1 }],
    ];
    for (const [n, items, extra] of odd) expect([n, (await checkProjects("Zqxvbloomtrak", github(items, extra))).status]).toEqual([n, "unknown"]);
    const same = Array.from({ length: 100 }, (_, i) => repo(`a/thing-${i}`));
    expect((await checkProjects("Zqxvbloomtrak", github(same, { total_count: 150 }))).status).toBe("unknown");
  });
  test("a partial answer is not saved, so the next run asks again; a match in it still counts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ncc-partial-"));
    let calls = 0;
    const f = (items: object[]) => new CachedFetcher({ cacheDir: dir, mode: "live", minIntervalMs: {}, rawFetch: async () => { calls++; return { status: 200, text: JSON.stringify({ total_count: items.length, incomplete_results: true, items }) }; } });
    expect((await checkProjects("Zqxv", f([]))).status).toBe("unknown");
    const first = calls;
    expect((await checkProjects("Zqxv", f([]))).status).toBe("unknown");
    expect(calls).toBe(first * 2);
    expect((await checkProjects("Zqxv", f([repo("a/zqxv")]))).status).toBe("caution");
    rmSync(dir, { recursive: true, force: true });
  });
  test("a match on a full page stops there and says at least; terminal codes in a description are dropped", async () => {
    const f = github([repo("a/zqxv", { description: "a\u001b[31mred\u202e" }), ...Array.from({ length: 99 }, (_, i) => repo(`a/zqxv-x${i}`))], { total_count: 900 });
    const r = await checkProjects("Zqxv", f);
    expect(f.asked.length).toBe(projectQueries("Zqxv").length);
    expect(r.summary).toContain("at least 1 ");
    expect(r.summary).not.toMatch(/[\u001b\u202e]/);
  });
  test("results past the first page are read, and a match there counts", async () => {
    const rest = Array.from({ length: 103 }, (_, i) => repo(`a/bloom-thing-${i}`));
    const paged = (all: object[]): Fetcher => ({
      async request(req, o) {
        const page = Number(new URL(req.url).searchParams.get("page") ?? 1);
        return { status: 200, text: o!.transform!(JSON.stringify({ total_count: all.length, incomplete_results: false, items: all.slice((page - 1) * 100, page * 100) })) };
      },
    });
    expect((await checkProjects("Zqxvbloom", paged(rest))).status).toBe("clear");
    expect((await checkProjects("Zqxvbloom", paged([...rest, repo("a/zqxv-bloom")]))).summary).toContain("a/zqxv-bloom");
  });
  test("a longer or similar name is listed, not a clash", async () => {
    const r = await checkProjects("Zqxvbloomtrak", github([repo("a/zqxvbloomtrack"), repo("a/other-thing")]));
    expect(r.status).toBe("clear");
    expect(r.hits.map((h) => [h.kind, h.label])).toEqual([["near", "a/zqxvbloomtrack"]]);
  });
  test("offline, a search that was not recorded stops the run", async () => {
    await expect(checkProjects("Zqxv", { request: async () => { throw new OfflineCacheMiss("x"); } })).rejects.toThrow(OfflineCacheMiss);
  });
  test("control: no project is clear", async () => {
    expect((await checkProjects("Zqxvbloomtrak", github([]))).status).toBe("clear");
  });
  test("refused, partial, cut short or unreadable answers are unknown, never clear", async () => {
    const near = [repo("a/zqxvbloomtrack")];
    const cases: [string, Fetcher][] = [
      ["403", github([], {}, 403)], ["429", github([], {}, 429)], ["500", github([], {}, 500)],
      ["partial", github(near, { incomplete_results: true })], ["cut", github(near, { total_count: 500 })],
      ["shape", github([], { items: "no" })], ["throws", { request: async () => { throw new Error("timeout"); } }],
    ];
    for (const [n, f] of cases) expect([n, (await checkProjects("Zqxvbloomtrak", f)).status]).toEqual([n, "unknown"]);
    expect((await checkProjects("Zqxvbloomtrak", github([], {}, 403))).summary).toContain("rate limit");
    expect((await checkProjects("日本", github([]))).status).toBe("unknown");
  });
});

describe("the verdict", () => {
  const quiet = (projects: Fetcher): CheckOptions => ({
    classes: [9], tlds: ["com"], skip: ["play", "handles", "sites"],
    domains: { check: async () => ({ status: "available", detail: "rdap 404" }) },
    fetcher: {
      async request(req: Parameters<Fetcher["request"]>[0], o: Parameters<Fetcher["request"]>[1]) {
        const host = new URL(req.url).host;
        if (host === "api.github.com") return projects.request(req, o);
        return { status: 200, text: JSON.stringify(host === "itunes.apple.com" ? { results: [] } : { hits: { hits: [] } }) };
      },
    },
  }) as unknown as CheckOptions;

  test("a public project with the name is caution, and the reason shows it", async () => {
    const r = await checkName("Zqxvbloomtrak", quiet(github([repo("someone/zqxv-bloomtrak")])));
    expect(r.verdict).toBe("caution");
    expect(r.reasons.join(" ")).toContain("someone/zqxv-bloomtrak");
  });
  test("a refused search is a named reason, not a clear", async () => {
    const r = await checkName("Zqxvbloomtrak", quiet(github([], {}, 403)));
    expect(r.verdict).toBe("caution");
    expect(r.reasons.join(" ")).toMatch(/not checked: GitHub projects, .*403/);
  });
  test("control: every source answers with nothing, so the name is clear", async () => {
    const r = await checkName("Zqxvbloomtrak", quiet(github([])));
    expect(r.verdict).toBe("clear");
    expect(r.reasons.join(" ")).toContain("no public GitHub project with this name");
  });
  test("a check of the real name with an unanswered domain is not clear", async () => {
    const o = { ...quiet(github([])), domains: { check: async () => ({ status: "unknown", detail: "whois timeout" }) } } as unknown as CheckOptions;
    const r = await checkName("Zqxvbloomtrak", o);
    expect(r.verdict).toBe("caution");
    expect(r.reasons).toContain("not checked: zqxvbloomtrak.com, whois timeout");
  });
  test("every skipped check is named, and none is called done", async () => {
    const o = { ...quiet(github([])), skip: ["appstore", "play", "sites", "projects", "handles", "domains"] };
    const text = (await checkName("Zqxvbloomtrak", o)).reasons.join("\n");
    for (const s of ["App Store", "Google Play", "addresses such as getNAME.com", "GitHub projects", "package and user names", "domains"]) expect(text).toMatch(new RegExp(`${s}.*skipped`));
    expect(text).not.toContain("no store app");
  });
  test("a handle or domain that did not answer is named and not clear; a taken one changes nothing", () => {
    const ok = [{ source: "uspto", status: "clear" as const, summary: "", hits: [] }];
    const h = (status: HandleRow["status"]): HandleRow => ({ platform: "github", handle: "x", status, detail: "unexpected HTTP 403", url: "" });
    const refused = decide(ok, [h("unknown")]);
    expect(refused.verdict).toBe("caution");
    expect(refused.reasons).toContain("not checked: GitHub user name, unexpected HTTP 403");
    expect(decide(ok, [], [{ domain: "x.co", tld: "co", status: "unknown", detail: "whois timeout" }]).reasons).toContain("not checked: x.co, whois timeout");
    expect(decide(ok, [h("taken"), h("available"), h("manual")]).verdict).toBe("clear");
  });
});

describe("GitHub user name when the API refuses", () => {
  const answers = (api: number, page: number): Fetcher => ({ request: async (req) => ({ status: new URL(req.url).host === "api.github.com" ? api : page, text: "" }) });
  const github = async (f: Fetcher) => (await checkHandles("zqxvbloomtrak", f, ["npm", "pypi", "bluesky"]))[0]!.status;
  test("the public profile page answers instead", async () => {
    expect(await github(answers(403, 404))).toBe("available");
    expect(await github(answers(429, 200))).toBe("taken");
  });
  test("the token goes to the API only, and one that can't be sent is left out", async () => {
    const seen: [string, boolean][] = [];
    const before = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = "made-up";
    try {
      await checkHandles("zqxvbloomtrak", { request: async (req) => { seen.push([new URL(req.url).host, "Authorization" in (req.headers ?? {})]); return { status: 403, text: "" }; } });
    } finally {
      if (before === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = before;
    }
    expect(seen.filter(([, sent]) => sent)).toEqual([["api.github.com", true]]);
    expect(seen).toContainEqual(["github.com", false]);
    expect(githubAuth("made-up\n")).toEqual({ Authorization: "Bearer made-up" });
    for (const t of [undefined, "", "a\nb", "a b"]) expect(githubAuth(t)).toEqual({});
  });
  test("searches keep to GitHub's 10 a minute", () => {
    expect(DEFAULT_MIN_INTERVAL_MS["api.github.com/search/repositories"]).toBeGreaterThanOrEqual(process.env.GITHUB_TOKEN ? 2000 : 6000);
  });
  test("both refused is unknown; an API answer is final", async () => {
    expect(await github(answers(403, 429))).toBe("unknown");
    expect(await github(answers(404, 200))).toBe("available");
  });
});
