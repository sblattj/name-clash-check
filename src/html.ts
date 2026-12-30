/**
 * The few parts of a stranger's page we read, taken in one forward pass. No pattern here ever
 * rescans the rest of the page, so a page built to be slow (half a megabyte of "<!--") is not.
 */
export interface PageParts {
  title: string;
  h1: string;
  /** Every <meta ...> tag, as written. */
  metas: string[];
  /** Visible text: no tags, scripts, styles or comments. */
  text: string;
}

/** Elements whose content is not page text. */
const HIDDEN = new Set(["script", "style", "noscript", "template", "svg"]);
const LONGEST_TAG = 20000;

/** The ">" that closes the tag opened at `from`, quotes respected; -1 if there is none nearby. */
function tagEnd(html: string, from: number, quotes: boolean): { end: number; clean: boolean } {
  const stop = Math.min(html.length, from + LONGEST_TAG);
  let quote = "";
  let first = -1;
  for (let i = from + 1; i < stop; i++) {
    const c = html[i]!;
    if (c === ">" && first < 0) first = i;
    if (first >= 0 && !quotes) return { end: first, clean: true };
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === ">") return { end: i, clean: true };
    // A quote only opens a value right after "=": <p class=x"> has a stray one.
    if ((c === '"' || c === "'") && /[=\s]/.test(html[i - 1]!)) quote = c;
  }
  return { end: first, clean: false };
}

export function pageParts(html: string): PageParts {
  // Lower case for ASCII only: the full version can change the length and so every index.
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  const text: string[] = [];
  const metas: string[] = [];
  const h1: string[] = [];
  let title: string | undefined;
  let h1State: "before" | "in" | "after" = "before";
  const say = (s: string) => {
    if (!s) return;
    text.push(s);
    if (h1State === "in") h1.push(s);
  };

  // Tags with a quote that never closes cost a long look each; past a few, stop reading quotes.
  let unclosed = 0;
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) { say(html.slice(i)); break; }
    say(html.slice(i, lt));
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      if (end < 0) break;
      say(" ");
      i = end + 3;
      continue;
    }
    if (!/[a-z/!?]/.test(lower[lt + 1] ?? "")) { say("<"); i = lt + 1; continue; }
    const { end, clean } = tagEnd(html, lt, unclosed < 20);
    if (!clean) unclosed++;
    if (end < 0) { i = lt + LONGEST_TAG; continue; }
    const name = lower.slice(lt + 1, Math.min(end, lt + 20)).match(/^\/?[a-z0-9]+/)?.[0] ?? "";
    i = end + 1;
    say(" ");
    if (name === "meta") metas.push(html.slice(lt, end + 1));
    else if (name === "h1" && h1State === "before") h1State = "in";
    else if (name === "/h1" && h1State === "in") h1State = "after";
    else if (HIDDEN.has(name) && html[end - 1] !== "/") {
      const close = lower.indexOf(`</${name}`, i);
      if (close < 0) break;
      i = close;
    } else if (name === "title" && title === undefined) {
      const close = lower.indexOf("</title", i);
      title = close < 0 ? "" : html.slice(i, close);
      if (close >= 0) i = close;
    }
  }
  return { title: title ?? "", h1: h1.join(""), metas, text: text.join("") };
}

/** An attribute of one tag, without its quotes. */
export function attr(tag: string, name: string): string {
  const m = tag.match(new RegExp(`[\\s"'/]${name}\\s{0,20}=\\s{0,20}(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i"));
  return m?.[1] ?? m?.[2] ?? m?.[3] ?? "";
}
