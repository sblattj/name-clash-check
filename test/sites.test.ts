import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OfflineCacheMiss } from "../src/http.ts";
import { metaRefresh, type PageResult } from "../src/page.ts";
import { cachedSiteLooker, checkSites, clean, fetchSite, nameIn, readPage, siteAddresses, usesName } from "../src/sources/sites.ts";

const A = { domain: "gettapedeck.com", label: "gettapedeck" };
const page = (html: string, over: object = {}): PageResult => ({ state: "page", status: 200, url: `https://${A.domain}/`, html, ...over }) as PageResult;
const look = (html: string, over: object = {}) => readPage(page(html, over), A, "Tapedeck");
const used = (html: string, over: object = {}) => {
  const l = look(html, over);
  return l.state === "page" ? usesName(l, A, "Tapedeck") : l.state;
};
const filler = "<p>Plan your week with calm and order, every day of the year.</p>".repeat(3);

test("siteAddresses covers the plain name and the common forms, on the usual endings plus the caller's", () => {
  const d = siteAddresses("Tape Deck", ["fit", "com"]).map((a) => a.domain);
  for (const x of ["tapedeck.com", "tapedeck.fit", "gettapedeck.com", "gettapedeck.app", "tapedeckapp.com", "trytapedeck.io", "usetapedeck.com", "jointapedeck.com", "tapedeckhq.com"]) expect(d).toContain(x);
  expect(new Set(d).size).toBe(d.length);
  expect(siteAddresses("!!!", ["com"])).toEqual([]);
});

describe("nameIn", () => {
  test("one word, two words, and the page's own spelling", () => {
    expect(nameIn("Meet TapeDeck today", ["tapedeck"])).toBe("TapeDeck");
    expect(nameIn("Tape Deck: mixes", ["tapedeck"])).toBe("Tape Deck");
    expect(nameIn("Tape-Deck", ["tapedeck"])).toBe("Tape-Deck");
  });
  test("part of a longer word is not the name", () => {
    expect(nameIn("Tapedecks and audiotapedeck", ["tapedeck"])).toBe("");
  });
  test("as a name: prose in lower case does not count", () => {
    expect(nameIn("just press the tape deck button", ["tapedeck"], true)).toBe("");
    expect(nameIn("Tape Deck is here", ["tapedeck"], true)).toBe("Tape Deck");
  });
});

describe("what a page says about the name", () => {
  test("title, site name, h1, description or body text", () => {
    expect(used(`<title>TapeDeck - reminders</title>${filler}`)).toBe("TapeDeck");
    expect(used(`<title>Reminders</title><meta property="og:site_name" content="Tape Deck">${filler}`)).toBe("Tape Deck");
    expect(used(`<title>Reminders</title><h1><span>Tapedeck</span></h1>${filler}`)).toBe("Tapedeck");
    expect(used(`<title>Reminders</title><meta name="description" content="Why it's Tapedeck > others">${filler}`)).toBe("Tapedeck");
    expect(used(`<title>Reminders</title><p>Try Tapedeck now</p>${filler}`)).toBe("Tapedeck");
  });
  test("a product named after the whole address counts", () => {
    expect(used(`<title>GetTapedeck | sign in</title>${filler}`)).toBe("GetTapedeck");
  });
  test("a live page about something else, or that only prints its own address, does not", () => {
    expect(used(`<title>Garden sheds</title>${filler}`)).toBe("");
    expect(used(`<title>gettapedeck.com</title><p>gettapedeck.com</p>${filler}`)).toBe("");
  });
  test("for sale, parked and default pages do not, even with the name in the title", () => {
    for (const h of [
      "<title>gettapedeck.com is for sale</title>",
      "<title>Tapedeck</title><p>Buy this domain</p>",
      "<title>Tapedeck</title><p>This domain is parked free</p>",
      "<title>Welcome to nginx!</title><p>If you see this page, the web server works, nice and well.</p>",
      `<script>window.location.href="/lander"</script>`,
    ]) expect([h, used(h)]).toEqual([h, ""]);
    expect(used(`<title>Tapedeck</title>${filler}`, { url: "https://www.hugedomains.com/domain_profile.cfm?d=x" })).toBe("");
  });
  test("for sale in other languages", () => {
    for (const t of ["gettapedeck.com steht zum Verkauf", "gettapedeck.com est à vendre", "Este dominio está en venta", "Domein te koop"]) {
      expect([t, used(`<title>${t}</title>${filler}`)]).toEqual([t, ""]);
    }
  });
  test("a product that talks about something for sale, or its launch, is still a product", () => {
    expect(used(`<title>Tapedeck</title><p>Our album is for sale on Bandcamp.</p>${filler}`)).toBe("Tapedeck");
    expect(used(`<title>Tapedeck</title><h1>Future home of Tapedeck, launching in May</h1>${filler}`)).toBe("Tapedeck");
    expect(used(`<title>Tapedeck: know when a house is for sale</title>${filler}`)).toBe("Tapedeck");
    expect(used(`<title>Error tracking for teams | Tapedeck</title>${filler}`)).toBe("Tapedeck");
  });
  test("a short product page that prints its own address is not parked", () => {
    for (const b of ["Get gettapedeck.com on your phone.", "Buy gettapedeck.com gift cards here.", "Auf gettapedeck.com: Kassetten zu verkaufen.", "gettapedeck.com was registered as a trademark in 2020."]) {
      expect([b, used(`<title>Tapedeck</title><p>${b}</p>`)]).toEqual([b, "Tapedeck"]);
    }
    expect(used(`<title>Tapedeck.nl - tweedehands cassettes te koop</title>${filler}`)).toBe("Tapedeck");
  });
  test("names with &, names made of filler words, and names next to Japanese or Korean text", () => {
    const as = (name: string, title: string) => {
      const a = { domain: "x.com", label: "x" };
      const l = readPage(page(`<title>${title}</title>${filler}`, { url: "https://x.com/" }), a, name);
      return l.state === "page" ? usesName(l, a, name) : l.state;
    };
    expect(as("Salt & Pepper", "Salt &amp; Pepper")).toBe("Salt & Pepper");
    expect(as("Salt & Pepper", "Salt and Pepper")).toBe("Salt and Pepper");
    for (const n of ["Welcome Home", "Index", "Homepage"]) expect(as(n, n)).toBe(n);
    for (const t of ["Tapedeckへようこそ", "音楽アプリTapedeck", "Tapedeck은 앱입니다"]) expect(as("Tapedeck", t)).toBe("Tapedeck");
    expect(as("Café Zen", "Cafe\u0301 Zen")).toBe("Cafe\u0301 Zen");
  });
  test("og:title counts when the title does not have the name", () => {
    expect(used(`<title>Reminders</title><meta property="og:title" content="Tapedeck">${filler}`)).toBe("Tapedeck");
  });
  test("another address of the same name in the text is no use of it; that address is looked at itself", () => {
    expect(used(`<title>Garden sheds</title><p>not to be confused with tapedeck.net</p>${filler}`)).toBe("");
  });
  test("only its own address and filler words in the title is not a use; a brand written as an address is", () => {
    for (const t of ["gettapedeck.com - Home", "Welcome to gettapedeck.com", "www.gettapedeck.com | Coming soon", "gettapedeck.com ..."]) expect([t, used(`<title>${t}</title>${filler}`)]).toEqual([t, ""]);
    expect(used(`<title>tapedeck.io</title>${filler}`, { url: "https://tapedeck.io/" })).toBe("");
    expect(used(`<title>GetTapedeck.com: mixes for every week</title>${filler}`)).toBe("GetTapedeck");
    expect(used(`<title>Gettapedeck.com カセット</title>${filler}`)).toBe("Gettapedeck");
    expect(used(`<title>${"home ".repeat(20000)}x</title>${filler}`)).toBe("");
  });
  test("any form of the name counts on any address, and one lower-case word in the text too", () => {
    expect(used(`<title>TapedeckApp</title>${filler}`)).toBe("TapedeckApp");
    expect(used(`<title>Weekly planner</title><p>tapedeck keeps your week in order.</p>${filler}`)).toBe("tapedeck");
    expect(used(`<title>Old hifi</title><p>just press the tape deck button</p>${filler}`)).toBe("");
  });
  test("accents: Café Zen is looked up as cafezen and found as written", () => {
    expect(siteAddresses("Café Zen", ["com"])[0]!.domain).toBe("cafezen.com");
    const l = readPage(page(`<title>Café Zen, slow coffee</title>${filler}`), { domain: "cafezen.com", label: "cafezen" }, "Café Zen");
    expect(l.state === "page" && usesName(l, { domain: "cafezen.com", label: "cafezen" }, "Café Zen")).toBe("Café Zen");
  });
  test("a shop that sells things is not mistaken for a parked page", () => {
    expect(used(`<title>Tapedeck: buy and sell cassettes</title>${filler}`)).toBe("Tapedeck");
  });
  test("bot walls, errors and script-only pages did not answer", () => {
    expect(used("<title>Just a moment...</title>")).toBe("unanswered");
    expect(used(`<div id="root"></div><script src="/a.js"></script>`)).toBe("unanswered");
    for (const h of [
      `<title>React App</title><div id=root></div><script src=/a.js></script>`,
      `<title>Redirecting...</title><script>location.href="https://product.example/"</script>`,
      `<title>Hello</title><p>You will be sent on in a moment. If nothing happens, please use the link on this page.</p><script>window.location.replace("https://product.example/")</script>`,
      `<title>Hello</title><p>Please enable JavaScript in your browser to go on to this site, then load the page again.</p>`,
      "<p>Request unsuccessful. Incapsula incident ID: 100-200300400 and some more digits to make it long</p>",
      ...["Pardon Our Interruption", "Please wait...", "DDoS-Guard", "Client Challenge", "Access to this page has been denied", "Nur einen Moment…", "Error 1020"].map((t) => `<title>${t}</title>${filler}`),
      ...["Making sure you&#39;re not a bot!", "Bot Verification", "Are you human?", "Please verify you’re human", "Let's confirm you are human", "Performing security verification"].map((t) => `<title>${t}</title>${filler}`),
      `<title>Hello</title><div id=root>Loading the application, this can take a few seconds on a slow connection, thank you for waiting.</div><script src=/a.js></script>`,
      `<title>Hello</title>${filler}<script>var u="https://product.example/";window.location.href=u</script>`,
      `<title>shop</title><h1>Verify you are human</h1>${filler}`,
    ]) expect([h, used(h)]).toEqual([h, "unanswered"]);
    expect(used("<title>Just a moment...</title>", { status: 404 })).toBe("unanswered");
    expect(used("<title>Not found</title>", { status: 404 })).toBe("");
    for (const status of [401, 403, 429, 500, 503]) expect(used(`<title>x</title>`, { status })).toBe("unanswered");
  });
});

test("page text is decoded, stripped of control and hidden characters, and clipped", () => {
  expect(clean("Tape&#27;[31m &amp;\u202e Deck\n\u200b!", 50)).toBe("Tape [31m & Deck !");
  expect(clean("&constructor; &toString; x", 50)).toBe("&constructor; &toString; x");
  expect(clean("x".repeat(500), 20)).toBe(`${"x".repeat(17)}...`);
});

describe("fetchSite", () => {
  const from = (m: Record<string, PageResult>) => async (u: string) => m[u] ?? ({ state: "none", detail: "no address in DNS" } as PageResult);
  test("falls back to http, then to www", async () => {
    expect((await fetchSite("a.test", from({ "https://a.test/": { state: "unanswered", detail: "CERT" }, "http://a.test/": page("x") }))).state).toBe("page");
    expect((await fetchSite("a.test", from({ "https://www.a.test/": page("x") }))).state).toBe("page");
  });
  test("www is tried even when DNS has no such host: some resolvers say that for a name that exists", async () => {
    const get = async (u: string): Promise<PageResult> => (u.startsWith("https://www.") ? page("x") : { state: "none", detail: "no such host in DNS" });
    expect((await fetchSite("a.test", get)).state).toBe("page");
  });
  test("one failure among 'none' answers stays unanswered", async () => {
    expect((await fetchSite("a.test", from({ "https://a.test/": { state: "unanswered", detail: "timed out" } }))).state).toBe("unanswered");
    expect((await fetchSite("a.test", from({}))).state).toBe("none");
  });
});

describe("checkSites", () => {
  const field = `<title>TapeDeck</title><p>The app for iPhone. Download the software, free API and dashboard.</p>${filler}`;
  const looker = (pages: Record<string, string>) => ({
    look: async (d: string) => (pages[d] ? readPage(page(pages[d]!, { url: `https://${d}/` }), { domain: d, label: d.split(".")[0]! }, "Tapedeck") : ({ state: "none", detail: "" } as const)),
  });
  test("says when the page looks like the chosen field, and lists those first", async () => {
    const r = await checkSites("Tapedeck", ["com"], [9, 42], looker({ "tapedeck.com": `<title>Tapedeck Records</title>${filler}`, "gettapedeck.com": field }));
    expect(r.status).toBe("caution");
    expect(r.hits[0]!.label).toBe("gettapedeck.com");
    expect(r.hits[0]!.detail).toContain("looks like your field (class 9, 42)");
    expect(r.hits[1]!.detail).not.toContain("your field");
  });
  test("a taken address with another site or a parked page is listed, not a clash", async () => {
    const r = await checkSites("Tapedeck", ["com"], [9], looker({ "gettapedeck.com": `<title>Garden sheds</title>${filler}`, "tapedeckapp.com": "<title>tapedeckapp.com is for sale</title>" }));
    expect(r.status).toBe("clear");
    expect(r.hits.map((h) => h.kind)).toEqual(["other-site", "other-site"]);
  });
});

test("a name too long for a DNS label is not looked up, and never clear", async () => {
  const long = "a".repeat(64);
  expect(siteAddresses(long, ["com"])).toEqual([]);
  expect(siteAddresses("a".repeat(62), ["com"]).every((a) => a.label.length <= 63)).toBe(true);
  expect((await checkSites(long, ["com"], [9], { look: async () => ({ state: "none", detail: "" }) })).status).toBe("unknown");
  const s = (await checkSites("a".repeat(62), ["com"], [9], { look: async () => ({ state: "none", detail: "" }) })).summary;
  expect(s).not.toContain("other forms");
});

test("every live address is named in the summary, not only the first three", async () => {
  const all = siteAddresses("Tapedeck", ["com"]).slice(0, 8).map((a) => a.domain);
  const r = await checkSites("Tapedeck", ["com"], [9], {
    look: async (d) => (all.includes(d) ? readPage(page(`<title>Tapedeck</title>${filler}`, { url: `https://${d}/` }), { domain: d, label: "tapedeck" }, "Tapedeck") : { state: "none", detail: "" }),
  });
  for (const d of all) expect(r.summary).toContain(d);
});

describe("cachedSiteLooker", () => {
  const good = async (): Promise<PageResult> => page(`<title>Tapedeck</title>${filler}`);
  const seeded = (content: string) => {
    const dir = mkdtempSync(join(tmpdir(), "ncc-sites-"));
    mkdirSync(join(dir, "sites"));
    writeFileSync(join(dir, "sites", "tapedeck.json"), content);
    return dir;
  };
  test("a damaged entry or file is asked again, never trusted", async () => {
    const savedAt = new Date().toISOString();
    const whole = { state: "page", finalUrl: "zz", title: "", siteName: "", h1: "", description: "", inBody: "", parked: false, classes: [], detail: "", savedAt };
    for (const c of ["null", "[]", "{", ...[{ state: "page", savedAt }, whole, { state: "weird", savedAt }, null].map((e) => JSON.stringify({ "gettapedeck.com": e }))]) {
      const l = await cachedSiteLooker(seeded(c), "live", undefined, good).look("gettapedeck.com", "Tapedeck");
      expect([c, l.state === "page" && l.title]).toEqual([c, "Tapedeck"]);
    }
  });
  test("a cache that can't be written still gives the answer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ncc-sites-"));
    mkdirSync(join(dir, "sites"));
    chmodSync(join(dir, "sites"), 0o500);
    expect(await cachedSiteLooker(dir, "live", undefined, good).look("gettapedeck.com", "Tapedeck")).toMatchObject({ title: "Tapedeck" });
  });
  test("of two saved answers the later one stays", async () => {
    const at = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    const dir = seeded(JSON.stringify({ "x.com": { state: "none", detail: "old", savedAt: at(72) } }));
    const slow = cachedSiteLooker(dir, "live", undefined, good);
    await slow.look("a.com", "Tapedeck");
    await cachedSiteLooker(dir, "live", undefined, good).look("x.com", "Tapedeck");
    await slow.look("b.com", "Tapedeck");
    expect(JSON.parse(readFileSync(join(dir, "sites", "tapedeck.json"), "utf8"))["x.com"].state).toBe("page");
  });
  test("two runs on one cache keep each other's answers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ncc-sites-"));
    const [a, b] = [cachedSiteLooker(dir, "live", undefined, good), cachedSiteLooker(dir, "live", undefined, good)];
    await a.look("a.com", "Tapedeck");
    await b.look("b.com", "Tapedeck");
    await a.look("c.com", "Tapedeck");
    expect(Object.keys(JSON.parse(readFileSync(join(dir, "sites", "tapedeck.json"), "utf8"))).sort()).toEqual(["a.com", "b.com", "c.com"]);
  });
  test("keeps answers, asks again for one that did not answer, replays both offline", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ncc-sites-"));
    let calls = 0;
    const get = async (u: string): Promise<PageResult> => {
      calls++;
      return u.includes("bad") ? { state: "unanswered", detail: "HTTP 403" } : page(`<title>Tapedeck</title>${filler}`);
    };
    const live = () => cachedSiteLooker(dir, "live", undefined, get);
    await live().look("gettapedeck.com", "Tapedeck");
    expect(calls).toBe(1);
    await live().look("gettapedeck.com", "Tapedeck");
    expect(calls).toBe(1);
    await live().look("bad.com", "Tapedeck");
    const before = calls;
    await live().look("bad.com", "Tapedeck");
    expect(calls).toBeGreaterThan(before);
    const off = cachedSiteLooker(dir, "offline", undefined, get);
    const n = calls;
    expect(await off.look("gettapedeck.com", "Tapedeck")).toMatchObject({ state: "page", title: "Tapedeck" });
    expect((await off.look("bad.com", "Tapedeck")).state).toBe("unanswered");
    await expect(off.look("new.com", "Tapedeck")).rejects.toBeInstanceOf(OfflineCacheMiss);
    expect(calls).toBe(n);
  });
});

describe("a hostile page can't hang the reader", () => {
  const n = 400_000;
  const fill = (s: string) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
  for (const s of ["<!--", "<meta ", '<meta name="', "<title>", "<", "<a ", "<h1>", "<script>", "<svg><", "<meta http-equiv=refresh ", "&#", "</", '<a ">', "<a ' b>"]) {
    test(`400 KB of ${s}`, () => {
      const t = performance.now();
      look(fill(s));
      metaRefresh(fill(s));
      expect(performance.now() - t).toBeLessThan(1000);
    }, 4000);
  }
  test("control: the same reader still finds a title after a comment, a script and an odd tag", () => {
    expect(used(`<!-- <title>Old</title> --><script>"<title>No</title>"</script><p class=x">a < b<TITLE lang=en>Tapedeck</TITLE>${filler}`)).toBe("Tapedeck");
  });
});

describe("pages that are slow, odd or for sale", () => {
  const usedBy = (name: string, domain: string, html: string) => {
    const l = readPage(page(html, { url: `https://${domain}/` }), { domain, label: domain.split(".")[0]! }, name);
    return l.state === "page" ? usesName(l, { domain, label: domain.split(".")[0]! }, name) : l.state;
  };
  test("half a megabyte of accents, emoji or ampersands is read in a moment", () => {
    for (const unit of ["\u0301 ", "❤️ ", "& ", "a&a ", "é ", "a ж "]) {
      const t = performance.now();
      look(`<title>x</title><p>${unit.repeat(Math.floor(500_000 / unit.length))}</p>`);
      expect(performance.now() - t).toBeLessThan(3000);
    }
  }, 60_000);
  test('"&" reads as "and", and as nothing when it joins two words', () => {
    expect(nameIn("H&M | Online", ["hm"])).toBe("H&M");
    expect(nameIn("H&M | Online", ["handm"])).toBe("H&M");
    expect(nameIn("Tape & Deck", ["tapedeck"])).toBe("");
    expect(nameIn("B & C", ["band"])).toBe("");
  });
  test("an address offered for sale is not a product", () => {
    for (const t of ["GetTapedeck.com For Sale", "gettapedeck.com - for sale", "Buy GetTapedeck.com", "gettapedeck.com est réservé", "gettapedeck.com – hier entsteht eine neue Internetpräsenz", "gettapedeck.com - Domain parking"]) expect([t, used(`<title>${t}</title>${filler}`)]).toEqual([t, ""]);
  });
  test("a product that writes about domains or sales is one", () => {
    expect(used(`<title>Tapedeck</title><p>Find out if a domain name is for sale.</p>${filler}`)).toBe("Tapedeck");
    expect(used(`<title>Tapedeck: domain parking made easy</title>${filler}`)).toBe("Tapedeck");
    expect(used(`<title>Tapedeck</title><p>This page was registered to Tapedeck Ltd</p>${filler}`)).toBe("Tapedeck");
    expect(used(`<title>GetTapedeck.com: cassettes for sale</title>${filler}`)).toBe("GetTapedeck");
    expect(used(`<title>Tapedeck</title><p>This domain is for sale.</p>`)).toBe("");
  });
  test("a name made of filler words, an address as the tab title, a soft hyphen", () => {
    expect(usedBy("Welcome Home", "welcomehome.com", `<title>Welcome Home | welcomehome.com</title>${filler}`)).toBe("Welcome Home");
    expect(used(`<title>gettapedeck.com</title><meta property="og:title" content="Tapedeck: mixes for every week">${filler}`)).toBe("Tapedeck");
    expect(used(`<title>Tape&shy;deck</title>${filler}`)).toBe("Tapedeck");
  });
  test("a script-only page with status 404 was not seen; a plain 404 was", () => {
    expect(used(`<div id="app"></div><script src="/a.js"></script>`, { status: 404 })).toBe("unanswered");
    expect(used(`<title>404 Not Found</title><script src="/a.js"></script>`, { status: 404 })).toBe("");
  });
});

describe("a shop, a brand or a long page is not parked or skipped", () => {
  test("the tab title wins over a bare address in og:title", () => {
    for (const og of ["gettapedeck.com", "GetTapedeck.com - Home", "Welcome to GetTapedeck.com"]) expect(used(`<title>GetTapedeck.com: mixes for every week</title><meta property="og:title" content="${og}">${filler}`)).toBe("GetTapedeck");
  });
  test('a name may start with "&"', () => {
    expect(nameIn("&pizza | Oblong pizza", ["andpizza"])).toBe("&pizza");
    expect(nameIn("& Other Stories | Fashion", ["andotherstories"])).toBe("& Other Stories");
  });
  test("a shop's own sale words are not a parked page; the same words alone are", () => {
    for (const t of ["GetTapedeck.com | En venta: casas y pisos", "GetTapedeck.com - Te koop en te huur", "GetTapedeck.com - zu verkaufen: Kassetten", "GetTapedeck.com, à venda: discos", "GetTapedeck.com: hier entsteht deine Musik", "GetTapedeck.com | Parking", "Buy GetTapedeck.com カセットテープ"]) expect([t, used(`<title>${t}</title>${filler}`)]).toEqual([t, "GetTapedeck"]);
    for (const t of ["gettapedeck.com | en venta", "gettapedeck.com - te koop", "gettapedeck.com zu verkaufen"]) expect([t, used(`<title>${t}</title>${filler}`)]).toEqual([t, ""]);
  });
  test("a page too long to read to the end was not seen, whitespace aside", () => {
    expect(used(`<title>x</title><p>${"word ".repeat(42_000)}</p><footer>Tapedeck</footer>`)).toBe("unanswered");
    expect(used(`<title>x</title>${filler}<p>${" ".repeat(210_000)}</p><footer>Tapedeck</footer>`)).toBe("Tapedeck");
  });
});

test("a filler name in the tab, a wall behind a bare og:title, and 'réservé aux'", () => {
  const A2 = { domain: "welcomehome.com", label: "welcomehome" };
  const l = readPage(page(`<title>Welcome Home</title><meta property="og:title" content="welcomehome.com">${filler}`, { url: "https://welcomehome.com/" }), A2, "Welcome Home");
  expect(l.state === "page" && usesName(l, A2, "Welcome Home")).toBe("Welcome Home");
  expect(used(`<title>Just a moment...</title><meta property="og:title" content="gettapedeck.com">${filler.repeat(10)}`)).toBe("unanswered");
  expect(used(`<title>GetTapedeck.com est réservé aux membres</title>${filler}`)).toBe("GetTapedeck");
});
