#!/usr/bin/env node
// compaction-check —— does context compaction make your agent stop talking?
//
// Reads agent session transcripts, finds every compaction event, and compares
// the mean assistant text length in the 30 steps before vs. after.
// Then does the same at 30 evenly-spaced *non*-compaction points as a placebo,
// because output length drifts on its own and a single before/after number
// proves nothing.
//
// Usage:
//   node check.mjs <sessions-dir> [--window 30] [--placebo 30] [--json out.json]
//
// Currently supports the DSH CLI session format
//   <sessions-dir>/**/session.v4.jsonl.zstd   (multi-frame zstd, one JSON event per frame)
// Other formats: see "Porting" in README.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2);
const ROOT = args[0];
if (!ROOT) {
  console.error('usage: node check.mjs <sessions-dir> [--window 30] [--placebo 30] [--json out.json]');
  process.exit(1);
}
const getArg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? Number(args[i + 1]) : d; };
const W = getArg('--window', 30);
const PLACEBO_N = getArg('--placebo', 30);
const jsonIdx = args.indexOf('--json');
const JSON_OUT = jsonIdx >= 0 ? args[jsonIdx + 1] : null;

// ── transcript decoding ───────────────────────────────────────────────
// DSH writes one zstd frame per log line (append-only). zstdDecompressSync only
// decodes the first frame, so we split on the frame magic and decode each.
const MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

export function decodeZstdFrames(buf) {
  const starts = [];
  for (let i = 0; i + 4 <= buf.length; i++) {
    if (buf[i] === MAGIC[0] && buf[i + 1] === MAGIC[1] && buf[i + 2] === MAGIC[2] && buf[i + 3] === MAGIC[3]) starts.push(i);
  }
  const chunks = [];
  let failed = 0;
  for (let k = 0; k < starts.length; k++) {
    const s = starts[k];
    const e = k + 1 < starts.length ? starts[k + 1] : buf.length;
    try { chunks.push(zlib.zstdDecompressSync(buf.subarray(s, e))); } catch { failed++; }
  }
  return { text: Buffer.concat(chunks).toString('utf8'), frames: starts.length, failed };
}

function readEvents(file) {
  const { text } = decodeZstdFrames(fs.readFileSync(file));
  return text.split('\n').filter(Boolean).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
}

// Assistant text = the concatenation of content parts with type === 'text'.
// Tool calls / reasoning are deliberately excluded: we are measuring how much
// the agent *says*, not how much it does.
function assistantText(data) {
  const c = data?.message?.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c.filter((p) => p.type === 'text').map((p) => p.text || '').join('');
}

// ── measurement ───────────────────────────────────────────────────────
const dropAt = (lens, m) => {
  const before = lens.slice(m - W, m);
  const after = lens.slice(m, m + W);
  if (before.length < W || after.length < W) return null;
  const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const b = avg(before);
  if (b === 0) return null;
  return Math.round((1 - avg(after) / b) * 100);
};

function walkSessionFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSessionFiles(p, out);
    else if (e.name === 'session.v4.jsonl.zstd') out.push(p);
  }
  return out;
}

function analyze(dir) {
  const files = walkSessionFiles(dir).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  if (!files.length) {
    console.error(`no session.v4.jsonl.zstd under ${dir}`);
    process.exit(2);
  }
  const real = [], placebo = [], perSession = [];
  let scanned = 0, withCompaction = 0;

  for (const f of files) {
    let events;
    try { events = readEvents(f); } catch { continue; }
    scanned++;
    const lens = [], marks = new Set();
    let step = 0;
    for (const o of events) {
      if (o.type === 'assistant/message') { lens.push(assistantText(o.data).length); step++; }
      else if (o.type === 'compaction/end') marks.add(step);
    }
    if (!marks.size) continue;
    withCompaction++;
    const sid = path.basename(path.dirname(f)).slice(0, 12);
    const sessDrops = [];
    for (const m of marks) {
      const d = dropAt(lens, m);
      if (d !== null) { real.push(d); sessDrops.push(d); }
    }
    for (let i = 0; i < PLACEBO_N && lens.length > 2 * W; i++) {
      const m = W + Math.floor(((lens.length - 2 * W) * (i + 0.5)) / PLACEBO_N);
      if (marks.has(m)) continue;
      const d = dropAt(lens, m);
      if (d !== null) placebo.push(d);
    }
    perSession.push({ sid, steps: lens.length, compactions: marks.size, drops: sessDrops });
  }
  return { real, placebo, perSession, scanned, withCompaction };
}

const stat = (a) => {
  if (!a.length) return { n: 0 };
  const s = a.slice().sort((x, y) => x - y);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  return {
    n: a.length,
    mean: Math.round(a.reduce((x, y) => x + y, 0) / a.length),
    median: q(0.5),
    p25: q(0.25),
    p75: q(0.75),
    gt20: Math.round((a.filter((d) => d > 20).length / a.length) * 100),
  };
};

// ── report ────────────────────────────────────────────────────────────
const { real, placebo, perSession, scanned, withCompaction } = analyze(ROOT);
const R = stat(real), P = stat(placebo);

console.log(`scanned ${scanned} transcripts · ${withCompaction} with compaction · ${real.length} compaction events\n`);
console.log('session        steps  compactions  drops(%)');
for (const s of perSession) console.log(`${s.sid.padEnd(14)} ${String(s.steps).padStart(5)}  ${String(s.compactions).padStart(11)}  ${s.drops.join(', ') || '-'}`);

console.log('\ngroup        n     mean   median   p25   p75   >20%');
const line = (name, S) => console.log(`${name.padEnd(12)} ${String(S.n).padStart(3)}  ${String(S.mean).padStart(6)}%  ${String(S.median).padStart(6)}%  ${String(S.p25).padStart(4)}%  ${String(S.p75).padStart(4)}%  ${String(S.gt20).padStart(4)}%`);
line('compaction', R);
line('placebo', P);

console.log('');
if (R.n < 10) console.log('⚠ Fewer than 10 compaction events — treat this as a smoke test, not a result.');
const delta = R.median - P.median;
console.log(delta >= 10
  ? `→ compaction points drop ${delta}pp more than placebo (median). Something real, mechanism unknown.`
  : `→ compaction and placebo look alike (Δmedian ${delta}pp). No evidence of a compaction effect in this data.`);

if (JSON_OUT) {
  fs.writeFileSync(JSON_OUT, JSON.stringify({ window: W, compaction: R, placebo: P, raw: { real, placebo } }, null, 1));
  console.log(`\nwrote ${JSON_OUT}`);
}
