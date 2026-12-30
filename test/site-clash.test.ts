import { describe, expect, test } from "bun:test";
import { checkName } from "../src/check.ts";
import type { CheckOptions } from "../src/types.ts";

// Every keyless source answers "nothing here"; only the address of a live product is left to find.
const quiet: CheckOptions["fetcher"] = {
  async request(req) {
    const host = new URL(req.url).host;
    if (host === "tmsearch.uspto.gov") return { status: 200, text: JSON.stringify({ hits: { hits: [] } }) };
    if (host === "itunes.apple.com") return { status: 200, text: JSON.stringify({ resultCount: 0, results: [] }) };
    return { status: 404, text: "" };
  },
};
const free: CheckOptions["domains"] = { check: async () => ({ status: "available", detail: "rdap 404" }) };
const page = (title: string, extra: object = {}) => ({ state: "page", finalUrl: "", title, siteName: "", h1: "", description: "", inBody: "", parked: false, classes: [], detail: "HTTP 200", ...extra });
const none = { state: "none", detail: "no such host" };
const run = (live: Record<string, object>, extra: Partial<CheckOptions> = {}) =>
  checkName("Zqxvbloomtrak", {
    classes: [9, 42], tlds: ["com"], fetcher: quiet, domains: free, skip: ["play", "handles", "projects"],
    sites: { look: async (domain: string) => live[domain] ?? none },
    ...extra,
  } as unknown as CheckOptions);

describe("a live product on a get- or -app address", () => {
  test("getNAME.com with the name in its title makes the name caution and is named in the reasons", async () => {
    const r = await run({ "getzqxvbloomtrak.com": page("Zqxvbloomtrak: reminders for small shops") });
    expect(r.verdict).toBe("caution");
    expect(r.reasons.join(" ")).toContain("getzqxvbloomtrak.com");
  });
  test("NAMEapp.com, with the name written as two words", async () => {
    const r = await run({ "zqxvbloomtrakapp.com": page("Zqxv Bloomtrak | Plan your week") });
    expect(r.verdict).toBe("caution");
    expect(r.reasons.join(" ")).toContain("zqxvbloomtrakapp.com");
  });
  test("NAME on a country or newer ending the caller did not ask for", async () => {
    for (const d of ["zqxvbloomtrak.ch", "zqxvbloomtrak.so", "zqxvbloomtrak.co.uk"]) {
      const r = await run({ [d]: page("Zqxvbloomtrak: reminders for small shops") });
      expect([d, r.verdict]).toEqual([d, "caution"]);
      expect(r.reasons.join(" ")).toContain(d);
    }
  });
  test("addresses that all lead to one site are one hit that names each of them", async () => {
    const same = page("Zqxvbloomtrak", { finalUrl: "https://www.zqxvbloomtrak.com/" });
    const r = await run({ "zqxvbloomtrak.com": same, "zqxvbloomtrak.so": same, "getzqxvbloomtrak.com": same });
    const hits = r.sources.find((s) => s.source === "sites")!.hits.filter((h) => h.kind === "exact");
    expect(hits.length).toBe(1);
    expect(r.reasons.join(" ")).toContain("zqxvbloomtrak.so");
    expect(r.reasons.join(" ")).toContain("getzqxvbloomtrak.com");
  });
  test("control: nothing on any address stays clear, and says how many were checked", async () => {
    const r = await run({});
    expect(r.verdict).toBe("clear");
    expect(r.reasons.join(" ")).toMatch(/no live site .*\d+ addresses/);
  });
  test("an address that did not answer is never clear", async () => {
    const r = await run({ "getzqxvbloomtrak.com": { state: "unanswered", detail: "HTTP 403" } });
    expect(r.verdict).toBe("caution");
    expect(r.reasons.join(" ")).toContain("getzqxvbloomtrak.com");
  });
  test("a look that throws is unanswered, not clear", async () => {
    const r = await run({}, { sites: { look: async () => { throw new Error("boom"); } } } as Partial<CheckOptions>);
    expect(r.verdict).toBe("caution");
  });
  test("skipped on purpose: the report says the addresses were not looked at", async () => {
    const r = await run({}, { skip: ["play", "handles", "projects", "sites"] });
    expect(r.reasons.join(" ")).toMatch(/not checked/);
  });
});
