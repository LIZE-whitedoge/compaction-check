# compaction-check

Does context compaction make your agent stop talking?

A ~200-line script that measures it on **your own** transcripts — and a placebo
control, because output length drifts on its own and a single before/after
number proves nothing.

![chart](chart.png)

## The observation

Measured on **DeepSeek Harness** — the DSH desktop client, process name
`DeepSeek Orb` — reading its session transcripts from `~/.dsh/sessions`.

Long-running agents summarize their history when the context window fills. DSH
does it at a 256K token budget, and the resulting summary has three sections:
`Primary Request and Intent` / `Key Technical Concepts` / `Files and Code`.
That is nouns only — **not a single verbatim assistant reply survives**.

In our own sessions we noticed the agent getting terser afterwards: fewer
explanations, more bare tool calls, occasionally single-sentence turns where it
used to write a paragraph.

The community has names for the symptom ("meme contamination", "context rot").
This repo does not add another name. It adds a measurement.

## What it measures

For every `compaction/end` event in a session:

1. take the mean length of assistant **text** in the 30 steps before
2. same for the 30 steps after
3. report the drop, as a percentage

Assistant text = `content` parts with `type === "text"`. Tool calls and
reasoning blocks are excluded — we are measuring how much the agent *says*, not
how much it does. This matters: an agent that silently calls six tools in a row
has a text length of zero, and that is a real signal, not a missing value.

Then the same computation at **30 evenly-spaced non-compaction points** in the
same session. Those form the placebo distribution. If compaction points look
like placebo points, there is no effect to explain.

## Why a placebo control (and not just before/after)

The naive measurement is: mean length before compaction, mean length after,
report the drop. On our worst session that gives −70%, which reads like a
catastrophic finding.

It isn't. Output length moves on its own:

- the work changes phase (design → implementation is far less talkative)
- tool-heavy stretches produce turns with no text at all
- one long explanation followed by three short ones looks like a 60% drop

None of that has anything to do with compaction. A before/after number cannot
separate "compaction did this" from "this is what the session was already doing".

A **placebo control** — a negative control: checkpoints where the intervention
did *not* happen — fixes this. In the same session we place 30 evenly-spaced
checkpoints that are not compaction events and run the identical computation:
same window, same metric, same code path.

- If placebo points drop as much as compaction points, the effect is not from
  compaction, it is the session's baseline variability.
- If placebo points stay flat while compaction points drop, compaction is doing
  something.

Concretely: **1% vs 21% median.** The number that matters is the gap (20
percentage points), not the 21%.

We shipped the first version of this without that control and it claimed a 70%
collapse. The control is what turned a scary number into a defensible one.

## Result on our data

DSH CLI transcripts, 259 session files, 25 sessions with compaction:

| group | n | mean | median | p25 | p75 | drop >20% |
|---|---|---|---|---|---|---|
| compaction points | 34 | −5% | **21%** | −11% | 38% | **59%** |
| placebo points | 734 | −207% | 1% | −49% | 38% | 38% |

**Median effect: +20 percentage points. Real, but not catastrophic.**

The mean is dragged negative by a handful of events where the agent got
*longer* after compaction (−242%, −123%). Those are not noise to be discarded —
they are counterexamples, and they mean any complete theory has to explain both
directions.

## What we tried to prove and could not

We started with a hard claim ("compaction causes a 70% collapse") and had to
walk it back. Recorded here so the next person does not redo it:

| hypothesis | test | result |
|---|---|---|
| Collapse is caused by the summary keeping only nouns | qualitative read of 4 summaries | plausible, **not tested** |
| Collapse happens when the tail has no long assistant text to anchor on | compare "last 5 non-empty replies" length, collapsed vs stable | **rejected** — 320 vs 304 chars, no difference |
| Adding 3 verbatim replies to the summary fixes it | A/B, 16 rounds, real tools | **inconclusive** — the fake tool harness drove both arms into an unrelated "tool is broken" loop |
| Compaction points differ from arbitrary points | placebo control | **supported** — 21% vs 1% median |

A single session accounts for 4 of the 6 largest drops. 21 events across 6
independent sessions is not enough to separate "compaction does this" from "this
one long coding session does this".

## What we think might be happening

Untested, listed so it can be attacked:

> Compaction replaces conversational history with a structured summary
> (intent / concepts / files). The summary preserves *what* the agent knows and
> discards *how it was speaking*. If response style is maintained by recent
> examples in context rather than by instructions, compression removes the only
> thing holding the style in place.

That last premise is testable on its own and is the interesting part. If style
is example-maintained, then style loss should track the number of verbatim
assistant examples left in context — not the compression ratio.

## Usage

```bash
node check.mjs <sessions-dir> [--window 30] [--placebo 30] [--json out.json]

# DSH
node check.mjs ~/.dsh/sessions --json result.json
```

Output: one line per session with its drops, then the two-group comparison and
a one-line verdict.

## Porting

`check.mjs` reads the DSH session format: `<dir>/**/session.v4.jsonl.zstd`,
multi-frame zstd, one JSON event per frame, events typed
`assistant/message` and `compaction/end`.

To port, replace two functions:

- `readEvents(file)` → return an array of `{ type, data }` objects
- the `assistantText(data)` extraction and the two event type strings

Everything else is format-agnostic.

## Limitations

- 34 compaction events, 6 independent sessions in this dataset. Underpowered.
- Length is a proxy. An agent can be terse and still correct — or verbose and
  useless. We are measuring a symptom users report, not quality.
- Placebo points are correlated with each other within a session (overlapping
  windows), so the effective n is smaller than 734.
- Only one agent runtime, one model family.

## License

MIT
