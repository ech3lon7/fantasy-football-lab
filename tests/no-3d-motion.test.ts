import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const banned = /rotate[XY]\(|rotate3d\(|perspective[(:]|(?<!backdrop-)filter:\s*blur/g;

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(path);
    return entry.name.endsWith(".css") ? [path] : [];
  });
}

// Returns the start of every block that contains `index`, innermost first.
function enclosingBlocks(css: string, index: number): { header: string; body: string }[] {
  const blocks: { header: string; body: string }[] = [];
  const open: number[] = [];
  const spans: [number, number][] = [];
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{") open.push(i);
    else if (css[i] === "}") {
      const start = open.pop();
      if (start !== undefined && start < index && i > index) spans.push([start, i]);
    }
  }
  spans.sort((a, b) => b[0] - a[0]);
  for (const [start, end] of spans) {
    const headerStart = Math.max(css.lastIndexOf("}", start - 1), css.lastIndexOf("{", start - 1), css.lastIndexOf(";", start - 1)) + 1;
    blocks.push({ header: css.slice(headerStart, start).trim(), body: css.slice(start + 1, end) });
  }
  return blocks;
}

it("no keyframes or animation rules in src turn in 3D or blur", () => {
  const offences: string[] = [];
  for (const file of cssFiles(join(process.cwd(), "src"))) {
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of css.matchAll(banned)) {
      const blocks = enclosingBlocks(css, match.index);
      const inKeyframes = blocks.some((block) => block.header.startsWith("@keyframes"));
      const inAnimationRule = blocks[0] !== undefined && /(^|[\s;])animation(-name)?\s*:/.test(blocks[0].body);
      if (inKeyframes || inAnimationRule) offences.push(`${file}: ${match[0]} in ${blocks[0]?.header ?? "?"}`);
    }
  }
  expect(offences).toEqual([]);
});
