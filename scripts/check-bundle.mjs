// Performance budget: fails when the gzipped client JavaScript grows past the budget.
// Run after `next build`. Budgets are deliberately a little above today's size, so regressions are noticed.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const BUDGET_KB = { totalJs: 240, largestChunk: 90 };
const dir = ".next/static/chunks";

const files = [];
(function walk(d) {
  for (const name of readdirSync(d)) {
    const full = join(d, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (name.endsWith(".js")) files.push(full);
  }
})(dir);

const sizes = files.map((f) => ({ file: f, kb: gzipSync(readFileSync(f)).length / 1024 })).sort((a, b) => b.kb - a.kb);
const total = sizes.reduce((s, x) => s + x.kb, 0);
const largest = sizes[0];

console.log(`Client JS (gzip): ${total.toFixed(1)} KB total across ${files.length} chunks; largest ${largest?.kb.toFixed(1)} KB (${largest?.file})`);
const failures = [];
if (total > BUDGET_KB.totalJs) failures.push(`total ${total.toFixed(1)} KB > ${BUDGET_KB.totalJs} KB`);
if (largest && largest.kb > BUDGET_KB.largestChunk) failures.push(`largest chunk ${largest.kb.toFixed(1)} KB > ${BUDGET_KB.largestChunk} KB`);
if (failures.length) {
  console.error(`Performance budget exceeded: ${failures.join("; ")}`);
  process.exit(1);
}
console.log(`Within budget (total ≤ ${BUDGET_KB.totalJs} KB, largest ≤ ${BUDGET_KB.largestChunk} KB).`);
