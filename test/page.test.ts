import { afterAll, describe, expect, test } from "bun:test";
import { resolveHost, getPage, isPublicIp, metaRefresh, NoAddress, type PageDeps } from "../src/page.ts";

// A local server stands in for the web. Every *.test name resolves to it, except where a test
// says otherwise; the real public-address rule is tested on its own.
const server: ReturnType<typeof Bun.serve> = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req): Promise<Response> {
    const { pathname } = new URL(req.url);
    const to = (location: string) => new Response(null, { status: 302, headers: { location } });
    if (pathname === "/") return new Response(`<title>home of ${req.headers.get("host")}</title>`);
    if (pathname === "/hop") return to("/");
    if (pathname === "/loop") return to(`/loop?${Math.random()}`);
    if (pathname === "/private") return to(`http://inside.test:${server.port}/`);
    if (pathname === "/ip") return to(`http://169.254.169.254:${server.port}/latest/`);
    if (pathname === "/file") return to("file:///etc/hosts");
    if (pathname === "/port") return to("http://site.test:22/");
    if (pathname === "/meta") return new Response(`<meta http-equiv="refresh" content="0;url=/">`);
    if (pathname === "/big") return new Response(`<title>Big</title>${"x".repeat(400000)}`);
    if (pathname === "/bomb") return new Response(Bun.gzipSync(Buffer.alloc(3_000_000, 65)), { headers: { "content-encoding": "gzip" } });
    if (pathname === "/gzip") return new Response(Bun.gzipSync(Buffer.from("<title>Zipped</title>")), { headers: { "content-encoding": "gzip" } });
    if (pathname === "/gzip2") return new Response(Bun.gzipSync(Bun.gzipSync(Buffer.from("<title>Zipped twice</title>"))), { headers: { "content-encoding": "gzip, gzip" } });
    if (pathname === "/oddzip") return new Response("<title>?</title>", { headers: { "content-encoding": "x-made-up" } });
    if (pathname === "/utf16") return new Response(Buffer.from("\ufeff<title>Sixteen</title>", "utf16le"), { headers: { "content-type": "text/html" } });
    if (pathname === "/utf16bare") return new Response(Buffer.from("<title>Sixteen</title>", "utf16le"), { headers: { "content-type": "text/html" } });
    if (pathname === "/latin") return new Response(Buffer.from("<title>Caf\xe9 Zen</title>", "latin1"), { headers: { "content-type": 'text/html; charset="iso-8859-1"' } });
    if (pathname === "/latinmeta") return new Response(Buffer.from('<meta charset=windows-1252><title>Caf\xe9 Zen</title>', "latin1"), { headers: { "content-type": "text/html" } });
    if (pathname === "/liar") return new Response(`<meta charset="${req.headers.get("host") && "unicode"}"><title>Liar</title>`, { headers: { "content-type": "text/html" } });
    if (pathname === "/liar2") return new Response("<title>Liar</title>", { headers: { "content-type": "text/html; charset=utf-16" } });
    if (pathname === "/rawgzip") return new Response(Bun.gzipSync(Buffer.from(Array.from({ length: 900 }, (_, i) => `<p>${i * 7919}</p>`).join(""))), { headers: { "content-type": "text/html; charset=iso-8859-1" } });
    if (pathname === "/pdf") return new Response(`%PDF-1.7 ${"plain words ".repeat(50)}`, { headers: { "content-type": "application/pdf" } });
    if (pathname === "/binary") return new Response(Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 7919 + 131) % 256)));
    if (pathname === "/login") return to(`http://user:secret@site.test:${server.port}/echo`);
    if (pathname === "/echo") return new Response(`auth=${req.headers.get("authorization")}`);
    if (pathname === "/slow") { await Bun.sleep(3000); return new Response("late"); }
    return new Response("no", { status: 403 });
  },
});
afterAll(() => server.stop(true));

const asked: string[] = [];
const deps: Partial<PageDeps> = {
  resolve: async (host) => {
    asked.push(host);
    if (host === "missing.test") throw new NoAddress("no such host in DNS");
    if (host === "broken.test") throw new Error("DNS ESERVFAIL");
    if (host === "slowdns.test") await Bun.sleep(1500);
    if (host === "mixed.test") return ["127.0.0.1", "10.0.0.5"];
    return [host === "inside.test" ? "10.0.0.5" : "127.0.0.1"];
  },
  allowIp: (ip) => ip === "127.0.0.1",
  allowPort: (p) => p === String(server.port),
  timeoutMs: 1500,
  maxBytes: 100_000,
};
const get = (path: string, host = "site.test") => getPage(`http://${host}:${server.port}${path}`, deps);

describe("getPage", () => {
  test("control: reads a page, connecting to the checked address under the page's own host name", async () => {
    const r = await get("/");
    expect(r).toMatchObject({ state: "page", status: 200 });
    expect(r.state === "page" && r.html).toContain(`home of site.test:${server.port}`);
  });
  test("follows a redirect and a meta refresh", async () => {
    for (const p of ["/hop", "/meta"]) {
      const r = await get(p);
      expect(r.state === "page" && r.html).toContain("home of");
    }
  });
  test("a redirect to a private address, a raw metadata IP, a file or another port is refused", async () => {
    expect(await get("/private")).toEqual({ state: "unanswered", detail: "address is not public" });
    expect(await get("/ip")).toEqual({ state: "unanswered", detail: "address is not public" });
    expect((await get("/file")).state).toBe("unanswered");
    expect(await get("/port")).toEqual({ state: "unanswered", detail: "redirects to port 22" });
  });
  test("one private address among public ones is enough to refuse", async () => {
    expect(await get("/", "mixed.test")).toEqual({ state: "unanswered", detail: "address is not public" });
  });
  test("each host is looked up once per hop, so the answer can't change between check and connect", async () => {
    asked.length = 0;
    await get("/");
    expect(asked).toEqual(["site.test"]);
  });
  test("redirect loops, slow pages and compression bombs end as unanswered", async () => {
    expect((await get("/loop")).state).toBe("unanswered");
    expect(await get("/slow")).toEqual({ state: "unanswered", detail: "timed out" });
    expect((await get("/bomb")).state).toBe("unanswered");
  });
  test("a big page is cut at the limit, and gzip nobody asked for is still read", async () => {
    const big = await get("/big");
    expect(big.state === "page" && big.html.includes("<title>Big</title>") && big.html.length < 300_000).toBe(true);
    const zip = await get("/gzip");
    expect(zip.state === "page" && zip.html).toContain("Zipped");
  });
  test("a page in another encoding is read, never passed on as garbage", async () => {
    const html = async (p: string) => { const r = await get(p); return r.state === "page" ? r.html : r.state; };
    expect(await html("/gzip2")).toContain("Zipped twice");
    expect(await html("/utf16")).toContain("<title>Sixteen</title>");
    expect(await html("/latin")).toContain("Café Zen");
    for (const p of ["/liar", "/liar2"]) expect(await html(p)).toContain("<title>Liar</title>");
    expect(await html("/latinmeta")).toContain("Café Zen");
    for (const p of ["/oddzip", "/utf16bare", "/binary", "/rawgzip", "/pdf"]) expect([p, await html(p)]).toEqual([p, "unanswered"]);
  });
  test("a login in a redirect address is not sent", async () => {
    const r = await get("/login");
    expect(r.state === "page" && r.html).toBe("auth=null");
  });
  test("the time limit covers the DNS lookup too", async () => {
    const t = performance.now();
    expect(await getPage(`http://slowdns.test:${server.port}/`, { ...deps, timeoutMs: 200 })).toEqual({ state: "unanswered", detail: "timed out" });
    expect(performance.now() - t).toBeLessThan(1000);
  });
  test("no such host is 'none'; a DNS failure is not", async () => {
    expect((await get("/", "missing.test")).state).toBe("none");
    expect(await get("/", "broken.test")).toEqual({ state: "unanswered", detail: "DNS ESERVFAIL" });
  });
  test("nothing listening is 'none'", async () => {
    const r = await getPage("http://site.test:1/", { ...deps, allowPort: () => true });
    expect(r.state).toBe("none");
  });
});

describe("isPublicIp", () => {
  test("public addresses pass", () => {
    for (const ip of ["93.184.216.34", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"]) expect([ip, isPublicIp(ip)]).toEqual([ip, true]);
  });
  test("private, local, shared, mapped and tunnelled addresses do not", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:db8::1", "ff02::1", "nonsense"]) {
      expect([ip, isPublicIp(ip)]).toEqual([ip, false]);
    }
  });
});

test("metaRefresh reads the target and ignores a plain reload", () => {
  expect(metaRefresh(`<meta http-equiv="refresh" content="0; url='https://a.test/?a=1&amp;b=2'">`)).toBe("https://a.test/?a=1&b=2");
  expect(metaRefresh(`<meta http-equiv="refresh" content="30">`)).toBeUndefined();
});

describe("a DNS server that stumbles", () => {
  const fail = (code: string) => Object.assign(new Error(code), { code });
  const server = (answers: (string[] | Error)[]) => {
    const seen = { v4: 0 };
    return {
      seen,
      resolve4: async () => { const a = answers[Math.min(seen.v4++, answers.length - 1)]!; if (a instanceof Error) throw a; return a; },
      resolve6: async () => { throw fail("ENODATA"); },
    };
  };
  test("one failed answer is asked again, and the second answer counts", async () => {
    expect(await resolveHost("a.test", server([fail("ESERVFAIL"), ["93.184.215.14"]]), 1)).toEqual(["93.184.215.14"]);
  });
  test("two failures are an error, not 'no such name'; a timeout is not asked again", async () => {
    const twice = server([fail("ESERVFAIL")]);
    await expect(resolveHost("a.test", twice, 1)).rejects.toThrow("DNS ESERVFAIL");
    expect(twice.seen.v4).toBe(2);
    const slow = server([fail("ETIMEOUT")]);
    await expect(resolveHost("a.test", slow, 1)).rejects.toThrow("DNS ETIMEOUT");
    expect(slow.seen.v4).toBe(1);
  });
  test("control: a name that does not exist is asked once", async () => {
    const none = server([fail("ENOTFOUND")]);
    await expect(resolveHost("a.test", none, 1)).rejects.toThrow("no address in DNS");
    expect(none.seen.v4).toBe(1);
  });
});
