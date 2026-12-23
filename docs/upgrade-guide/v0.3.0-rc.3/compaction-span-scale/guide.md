---
kind: upgrade-guide
description: "Pressure compaction now prices the retained tail against the priced envelope: the retain floor yields toward half the surface when a request cannot fit its input budget, and degenerate spans skip with one warning per route instead of failing every step."
---

# Scale-coherent spans: retained floors yield and degenerate spans skip

English | [中文](guide.zh.md)

## Change

`dsh-compaction-basic` priced two scales with one threshold: the pressure trigger compares the whole request envelope (system prompt, tool schemas, and surface), while range selection, retention, and the shrink comparison price only the surface. On a route whose fixed overhead alone exceeds the trigger — or once repeated compaction has pushed the surface near the retained floor — selection could leave a shadowed span too small for any framed summary to beat. Every automatic step then failed `summary is not smaller than the shadowed content`, retried identically, and warned every turn while the context never shrank.

Two changes fix the mismatch. When the priced envelope exceeds the context window minus the routed output reservation, the retained floor yields toward half the priced surface, so the shadowed span stays large enough to price and condense. A selected span priced below the new `minShadowedSpanTokens` (default `2048`) skips summarization before the summary call, and a checkpoint that still cannot shrink its span is reported instead of thrown: both shapes warn once per routed target and return no result, so the step continues without retrying a doomed summary.

## Migration

1. New optional policy key `minShadowedSpanTokens` (default `2048`): the minimum route-priced span worth summarizing. Set it to `0` to summarize every selected span and rely on the shrink comparison alone.
2. No existing key changes: `thresholdRatio`, `retainRatio`, `retainTokens`, and `compactionRetries` keep their meanings. A route that previously failed `summary is not smaller than the shadowed content` every step now condenses with a yielded tail or skips with one warning.
3. Confirm: watch the profile log for `skips a degenerate shadowed span` once per route on tight sessions, and verify long sessions no longer repeat identical compaction failures every turn.
