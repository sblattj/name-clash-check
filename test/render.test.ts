import { expect, test } from "bun:test";
import { renderHtml } from "../src/render.ts";
import type { NameReport } from "../src/types.ts";

test("the HTML report has every hit, the seventh and later ones behind 'more'", () => {
  const hits = Array.from({ length: 10 }, (_, i) => ({ kind: "unanswered" as const, label: `tapedeck${i}.example`, detail: "did not answer" }));
  const r = { name: "Tapedeck", verdict: "caution", reasons: [], checkedAt: "2026-01-01T00:00:00Z", sources: [{ source: "sites", status: "unknown", summary: "", hits }], domains: [], handles: [] } as unknown as NameReport;
  const html = renderHtml([r]);
  for (const h of hits) expect(html).toContain(h.label);
  expect(html).toContain("<summary>4 more</summary>");
});
