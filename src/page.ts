import http from "node:http";
import https from "node:https";
import { Resolver } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import { USER_AGENT } from "./http.ts";
import { attr, pageParts } from "./html.ts";

/**
 * One plain GET of a stranger's web page. The address comes from a guess and the redirects from
 * the page's owner, so every hop is checked: http(s) on the normal ports only, public IPs only,
 * and the connection goes to the IPs that were checked (the name is not looked up a second time).
 * No scripts run; time, size and redirects are capped.
 */
export type PageResult =
  | { state: "page"; status: number; url: string; html: string }
  /** The name has no address, or nothing listens there: no site can live on it. */
  | { state: "none"; detail: string }
  | { state: "unanswered"; detail: string };

export interface PageDeps {
  resolve: (host: string) => Promise<string[]>;
  allowIp: (ip: string) => boolean;
  allowPort: (port: string) => boolean;
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
}

/** DNS said the host has no address (as opposed to not answering). */
export class NoAddress extends Error {}

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
// Tunnelled and documentation ranges inside 2000::/3; everything outside 2000::/3 is refused below.
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) blocked.addSubnet(net, bits, "ipv6");

export function isPublicIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !blocked.check(ip, "ipv4");
  if (v === 6) return /^[23][0-9a-f]{3}:/i.test(ip) && !blocked.check(ip, "ipv6");
  return false;
}

const dns = new Resolver({ timeout: 2500, tries: 2 });
const NO_ADDRESS = new Set(["ENOTFOUND", "ENODATA"]);

/** Asks again once when the DNS server reports a failure of its own; a timeout was already repeated. */
export async function resolveHost(host: string, from: { resolve4(h: string): Promise<string[]>; resolve6(h: string): Promise<string[]> } = dns, waitMs = 1000): Promise<string[]> {
  for (let attempt = 1; ; attempt++) {
    const answers = await Promise.allSettled([from.resolve4(host), from.resolve6(host)]);
    const ips = answers.flatMap((a) => (a.status === "fulfilled" ? a.value : []));
    if (ips.length) return ips;
    const failed = answers.find((a) => a.status === "rejected" && !NO_ADDRESS.has(a.reason?.code)) as PromiseRejectedResult | undefined;
    if (!failed) break;
    const code = failed.reason?.code ?? "failed";
    if (attempt === 2 || code === "ETIMEOUT") throw new Error(`DNS ${code}`);
    await new Promise((r) => setTimeout(r, waitMs));
  }
  // "No such name" and "a name without an address" look the same on some runtimes, so say only this.
  throw new NoAddress("no address in DNS");
}

export const PAGE_DEPS: PageDeps = {
  resolve: (host) => resolveHost(host),
  allowIp: isPublicIp,
  allowPort: (p) => p === "" || p === "80" || p === "443",
  timeoutMs: 10000,
  maxBytes: 512 * 1024,
  maxRedirects: 5,
};

interface Hop { status: number; location?: string; html: string }

/** The body as text, or an error: a page we can't read must not pass for one without the name. */
function decode(chunks: Buffer[], codings: string[], contentType: string, max: number): string {
  let buf: Buffer = Buffer.concat(chunks);
  // We ask for no compression; some servers send it anyway. A bomb is cut off at `max`.
  const opts = { maxOutputLength: max * 4 };
  if (codings.length > 3) throw new Error("page is compressed too many times");
  for (const c of codings.toReversed()) {
    if (c === "gzip" || c === "x-gzip") buf = gunzipSync(buf, opts);
    else if (c === "br") buf = brotliDecompressSync(buf, opts);
    else if (c === "deflate") buf = inflateSync(buf, opts);
    else throw new Error(`page is in an encoding this tool can't read (${c.slice(0, 20)})`);
  }
  buf = buf.subarray(0, codings.length ? max * 4 : max);

  // Servers that don't know the type say octet-stream; those bytes are judged below.
  if (/^\s*(image|audio|video|font|application\/(?!xhtml|xml|octet-stream))/i.test(contentType) || buf.subarray(0, 5).toString("latin1") === "%PDF-") throw new Error(`not a web page (${contentType.slice(0, 40) || "PDF"})`);
  const inTag = buf.subarray(0, 2048).toString("latin1").match(/<meta[^>]{0,200}charset\s{0,5}=\s{0,5}["']?([\w-]{1,30})/i)?.[1] ?? "";
  const bom = buf[0] === 0xff && buf[1] === 0xfe ? "utf-16le" : buf[0] === 0xfe && buf[1] === 0xff ? "utf-16be" : "";
  const named = contentType.match(/charset\s{0,5}=\s{0,5}["']?([\w-]{1,30})/i)?.[1] || inTag || "utf-8";
  let decoder = new TextDecoder("utf-8");
  try { decoder = new TextDecoder((bom || named) as "utf-8"); } catch { /* a made-up charset: read it as UTF-8 */ }
  // Real UTF-16 has zero bytes between its Latin letters; a page that only claims it is UTF-8.
  if (!bom && decoder.encoding.startsWith("utf-16") && !buf.subarray(0, 400).includes(0)) decoder = new TextDecoder("utf-8");
  const text = decoder.decode(buf);
  const start = text.slice(0, 4000);
  if ((start.match(/[\0-\x08\x0e-\x1a\x1c-\x1f\ufffd]/g)?.length ?? 0) > start.length / 20) throw new Error("page is not readable text");
  return text;
}

function getOnce(url: URL, ips: string[], deadline: number, d: PageDeps): Promise<Hop> {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn();
      req.destroy();
    };
    const addrs = ips.map((address) => ({ address, family: isIP(address) }));
    const req = lib.request(
      url,
      {
        method: "GET",
        agent: false,
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*;q=0.5", "Accept-Encoding": "identity", "Accept-Language": "en" },
        lookup: ((_host: string, o: { all?: boolean }, cb: (e: null, a: unknown, f?: number) => void) =>
          o?.all ? cb(null, addrs) : cb(null, addrs[0]!.address, addrs[0]!.family)) as never,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = res.headers.location;
        if (status >= 300 && status < 400 && location) return finish(() => resolve({ status, location, html: "" }));
        const codings = String(res.headers["content-encoding"] ?? "").toLowerCase().split(",").map((c) => c.trim()).filter((c) => c && c !== "identity");
        const type = String(res.headers["content-type"] ?? "");
        const chunks: Buffer[] = [];
        let size = 0;
        const end = () => finish(() => {
          try { resolve({ status, html: decode(chunks, codings, type, d.maxBytes) }); } catch (err) { reject(err); }
        });
        res.on("data", (c: Buffer) => {
          chunks.push(c);
          size += c.length;
          if (size < d.maxBytes) return;
          if (codings.length) finish(() => reject(new Error("compressed page over the size limit")));
          else end();
        });
        res.on("end", end);
        res.on("error", (e) => finish(() => reject(e)));
      },
    );
    const timer = setTimeout(() => finish(() => reject(new Error("timed out"))), Math.max(1, deadline - Date.now()));
    req.on("error", (e) => finish(() => reject(e)));
    req.end();
  });
}

/** The lookup, or an error once the time for this page is up. */
async function inTime<T>(work: Promise<T>, deadline: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timed out")), Math.max(1, deadline - Date.now())); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

/** `<meta http-equiv="refresh" content="0; url=...">`, the redirect that needs no script. */
export function metaRefresh(html: string): string | undefined {
  const tag = pageParts(html.slice(0, 20000)).metas.find((t) => attr(t, "http-equiv").toLowerCase() === "refresh");
  return tag && attr(tag, "content").match(/url\s{0,9}=\s{0,9}['"]?([^'"\s]+)/i)?.[1]?.replace(/&amp;/g, "&");
}

export async function getPage(start: string, deps: Partial<PageDeps> = {}): Promise<PageResult> {
  const d = { ...PAGE_DEPS, ...deps };
  const deadline = Date.now() + d.timeoutMs;
  let url = new URL(start);
  for (let hop = 0; hop <= d.maxRedirects; hop++) {
    if (url.protocol !== "https:" && url.protocol !== "http:") return { state: "unanswered", detail: `redirects to ${url.protocol} address` };
    if (!d.allowPort(url.port)) return { state: "unanswered", detail: `redirects to port ${url.port}` };
    const host = url.hostname.replace(/^\[|\]$/g, "");
    let ips: string[];
    try {
      ips = isIP(host) ? [host] : await inTime(d.resolve(host), deadline);
    } catch (err) {
      if (err instanceof NoAddress && hop === 0) return { state: "none", detail: err.message };
      return { state: "unanswered", detail: `${hop ? `redirect to ${host}: ` : ""}${err instanceof Error ? err.message : String(err)}` };
    }
    // Some parked names point here, but so does a DNS filter on the user's own network.
    if (!ips.length || !ips.every(d.allowIp)) return { state: "unanswered", detail: "address is not public" };
    if (Date.now() >= deadline) return { state: "unanswered", detail: "timed out" };
    let res: Hop;
    try {
      res = await getOnce(url, ips, deadline, d);
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      const refused = e?.code === "ECONNREFUSED" || e?.code === "ConnectionRefused";
      if (refused && hop === 0) return { state: "none", detail: "nothing listens there" };
      return { state: "unanswered", detail: e?.code || e?.message || String(err) };
    }
    const next = res.location ?? (res.status < 300 ? metaRefresh(res.html) : undefined);
    let to: URL | undefined;
    try { to = next ? new URL(next, url) : undefined; } catch { /* a broken target: judge the page we have */ }
    if (!to || to.href === url.href) {
      if (res.location) return { state: "unanswered", detail: "redirects to itself" };
      return { state: "page", status: res.status, url: url.href, html: res.html };
    }
    to.username = to.password = ""; // a login in a stranger's redirect is not ours to send
    url = to;
  }
  return { state: "unanswered", detail: `more than ${d.maxRedirects} redirects` };
}
