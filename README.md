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

**Point estimate: +20 percentage points — but the 95% CI is [−4.5, 28.0]. Not yet a result.**

The mean is dragged negative by a handful of events where the agent got
*longer* after compaction (−242%, −123%). Those are not noise to be discarded —
they are counterexamples, and they mean any complete theory has to explain both
directions.

## What we tried to prove and could not

We started with a hard claim ("compaction causes a 70% collapse") and had to
walk it back. Recorded here so the next person does not redo it:

| hypothesis | test | result |
|---|---|---|
| Collapse is caused by the summary keeping only nouns | count the "tic" (see below) before vs. after the first compaction, 59 independent sessions | **rejected** — 628 tic-steps before, 525 after; and most sessions that show it never compacted at all |
| Collapse happens when the tail has no long assistant text to anchor on | compare "last 5 non-empty replies" length, collapsed vs stable | **rejected** — 320 vs 304 chars, no difference |
| Adding 3 verbatim replies to the summary fixes it | A/B, 16 rounds, real tools | **inconclusive** — the fake tool harness drove both arms into an unrelated "tool is broken" loop |
| The tic is caused by a preceding tool failure leaking into the next turn | failure rate in the 10 steps before a tic-start vs. random steps | **rejected** — 100% vs 99%, mean 6.75 vs 6.90; baseline failure rate is 74–84%, so failure cannot explain the distribution |
| Compaction points differ from arbitrary points | placebo control | **underpowered** — 20pp point estimate, bootstrap 95% CI **[−4.5, 28.0]**, one-sided p = 0.093. The interval crosses zero. |

What the placebo control bought us is not that the effect is real, but that a
naive before/after number (−70% on the worst session) survives a much weaker
claim: somewhere between "no effect" and "a large effect". Getting to ±7pp needs
roughly 136 compaction events; we have 34.

A single session accounts for 4 of the 6 largest drops. Several sessions moved the
opposite way after compaction (−242%, −123%). Any complete account has to explain
both directions.

## The tic, and the one thing that held

Long sessions develop a tic. The reasoning block degrades into one- or two-character
sentences — `做。/写。/做。` ("do. / write. / do.") — repeated for a dozen lines.

It reads like a crash. Mostly it isn't:

| | tic steps | normal steps |
|---|---|---|
| reasoning length | 1430 chars | 914 chars |
| visible text length | 283 chars | 152 chars |
| mean tool calls | 0.88 | 0.98 |

Those turns say **more**, not less. And they are not stuck: tool arguments keep
changing.

What it does have is self-reinforcement:

| transition | probability |
|---|---|
| tic at step N+1, given tic at step N | **40.3%** (n=770) |
| tic at step N+1, given normal step N | **1.2%** (n=38,062) |

**33×.** Once it starts, reading its own output keeps it going.

But it is not self-sustaining — mean run 1.7 steps, longest 9. It climbs out.
And it is not compaction: 628 tic-steps before the first compaction vs. 525 after.

Which is why other people watch it spiral into a timeout and we never did: you need
a second condition. Tic + **repeated tool arguments** closes the loop — think, do the
same thing, get the same result, become more certain. In our 160 runs of 5+
consecutive same-tool steps, arguments never repeated. We have no sample of the
closed loop, so that last step is inference, not measurement.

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

**Update after the tic analysis:** this got weaker, not stronger. The tic shows up
in sessions that never compacted, so whatever maintains it is not the compaction
summary. The premise may still hold for *visible* style; it does not explain the
reasoning-side tic.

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
