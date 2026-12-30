import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Runs the real CLI entry point against the recorded cache only (--offline): any request
// that was not recorded throws, so these tests never touch the network.
// Pages and projects of strangers are not recorded, so the famous names skip those two checks.
const root = join(import.meta.dir, "..");
const OWN_ONLY = ["--skip", "sites,projects"];
async function run(...names: string[]) {
  const p = Bun.spawn(["bun", "src/cli.ts", "--offline", "--cache", "test/fixtures/http", "--json", "-", ...names], { cwd: root, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`cli exit ${code}: ${err}`);
  return JSON.parse(out) as { name: string; verdict: string; reasons: string[]; domains: { domain: string; status: string }[] }[];
}

describe("cli on recorded fixtures", () => {
  test("control: Nike is blocked by a live USPTO mark", async () => {
    const [nike] = await run(...OWN_ONLY, "Nike");
    expect(nike!.verdict).toBe("blocked");
    expect(nike!.reasons.join(" ")).toMatch(/NIKE/);
    expect(nike!.domains.find((d) => d.domain === "nike.com")?.status).toBe("taken");
  }, 30000);

  test("control: a made-up word is clear", async () => {
    const [z] = await run("Zqxvbloomtrak");
    expect(z!.verdict).toBe("clear");
    expect(z!.reasons.join(" ")).toMatch(/no live site with this name on \d+ addresses/);
  }, 30000);

  test("control: a one-letter misspelling of a fitness software mark is caution", async () => {
    const [m] = await run(...OWN_ONLY, "Mindbodi");
    expect(m!.verdict).toBe("caution");
    expect(m!.reasons.join(" ")).toMatch(/MINDBODY/);
  }, 30000);

  test("a famous mark with its words swapped inside the name is not clear (BodyMindHub)", async () => {
    const [p] = await run(...OWN_ONLY, "BodyMindHub");
    expect(["caution", "blocked"]).toContain(p!.verdict);
    expect(p!.reasons.join(" ")).toMatch(/MINDBODY/);
  }, 30000);
});

describe("cli: a live product on getNAME.com, from a made-up cache", () => {
  const dir = mkdtempSync(join(tmpdir(), "ncc-cli-"));
  const none = { state: "none", detail: "no such host in DNS" };
  const pages: Record<string, object> = {
    "getzqxvbloomtrak.com": { state: "page", finalUrl: "https://getzqxvbloomtrak.com/", title: "Zqxv Bloomtrak <img src=x onerror=alert(1)>", siteName: "", h1: "", description: "", inBody: "", parked: false, classes: [9], detail: "HTTP 200" },
  };
  test("the verdict names the address, and page text is escaped in the HTML report", async () => {
    const recorded = JSON.parse(readFileSync(join(root, "test/fixtures/http/sites/zqxvbloomtrak.json"), "utf8")) as object;
    const at = { savedAt: "2026-01-01T00:00:00.000Z" };
    const all = Object.fromEntries(Object.keys(recorded).map((d) => [d, { ...(pages[d] ?? none), ...at }]));
    mkdirSync(join(dir, "sites"), { recursive: true });
    writeFileSync(join(dir, "sites", "zqxvbloomtrak.json"), JSON.stringify(all));
    const html = join(dir, "out.html");
    const p = Bun.spawn(["bun", "src/cli.ts", "--offline", "--cache", dir, "--classes", "9", "--skip", "uspto,appstore,play,projects,handles,domains", "--html", html, "Zqxvbloomtrak"], { cwd: root, stdout: "pipe", stderr: "pipe" });
    const out = await new Response(p.stdout).text();
    expect(await p.exited).toBe(0);
    expect(out).toContain("CAUTION");
    expect(out).toContain("getzqxvbloomtrak.com");
    expect(out).toContain("looks like your field (class 9)");
    const page = readFileSync(html, "utf8");
    expect(page).toContain("getzqxvbloomtrak.com");
    expect(page).not.toContain("<img src=x");
  }, 30000);
});
