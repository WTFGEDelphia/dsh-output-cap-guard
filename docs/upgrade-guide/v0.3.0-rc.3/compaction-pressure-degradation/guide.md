---
kind: upgrade-guide
description: "Compaction budgets that a routed output reservation exhausts now degrade to window ratios with one warning per route instead of rejecting the route or skipping every step."
---

# Degraded compaction budgets warn instead of rejecting routes

English | [中文](guide.zh.md)

## Change

`dsh-compaction-basic` derives the condensation trigger from the context window `W`, the routed request's output reservation `O`, and `headroomTokens` `B`: normally `floor(min(W × thresholdRatio, W − O − B))`. When `O + B ≥ W` the capacity cap degenerates. Previously that rejected the route at first use: automatic compaction warned `step compaction failed ... leaving no pressure budget` once per routed target and skipped every step, and a model switch to such a destination failed with `MODEL_SWITCH_COMPACTION_FAILED` even for short history.

The route now keeps working. The resolved spec reports `pressureDegraded`, the trigger falls back to `floor(W × thresholdRatio)`, and ratio retention falls back to `retainRatio × W`; an explicit `retainTokens` still wins and is still checked against the trigger. The service logs one warning per routed target naming the reservation, headroom, window, and derived budgets, and points at the same fixes the old error did: reduce the effective request `maxTokens` or the compaction `headroomTokens`, or configure a larger adapter model `contextWindow`.

## Migration

1. No key changes: `thresholdRatio`, `headroomTokens`, `retainRatio`, `retainTokens`, and `modelPolicies` keep their meanings. A profile that previously hit `leaving no pressure budget` now condenses with window-ratio budgets.
2. To restore capacity-derived budgets on a tight route, lower the effective request `maxTokens` or set `modelPolicies[].headroomTokens` for that route, as in the [package README](../../../../packages/compaction/compaction-basic/README.md#tuning-when-condensation-starts).
3. Confirm: watch the profile log for `degrades to window-ratio budgets` once per route, and verify condensation events appear near `floor(W × thresholdRatio)` instead of every step warning `step compaction failed`.