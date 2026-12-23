---
kind: upgrade-guide
description: "压力压缩现在以信封尺度衡量保留尾部：请求超出输入预算时保留预算向表面的一半让位；退化段按每个路由告警一次后跳过，而不再每步失败重试。"
---

# 尺度一致的影子段：保留预算让位，退化段跳过

[English](guide.md) | 中文

## 变更

`dsh-compaction-basic` 曾用一个阈值给两个尺度计价：压力触发比较的是整个请求信封（系统提示、工具 schema 与表面），而选段、保留与收缩比较只给表面计价。当固定开销本身就超过触发阈值的路由——或反复压缩已把表面压到保留预算附近——选段可能留下一个小到任何摘要框架都无法胜过的影子段。于是每个自动步骤都以 `summary is not smaller than the shadowed content` 失败、原样重试，并每轮告警，而上下文始终不见下降。

两项变更修复了这一错位。当计价信封超过上下文窗口减去路由输出预留时，保留预算向已计价表面的一半让位，使影子段保持足够计价并压缩。计价低于新增 `minShadowedSpanTokens`（默认 `2048`）的段会在摘要调用前跳过；仍无法缩小自身段的检查点则被报告而非抛出：两种形态都对每个路由目标告警一次并返回空结果，步骤继续而不再重试注定失败的摘要。

## 迁移

1. 新增可选策略键 `minShadowedSpanTokens`（默认 `2048`）：值得摘要的最小路由计价段。设为 `0` 则对每个选中段都生成摘要，仅依赖收缩比较。
2. 既有键含义不变：`thresholdRatio`、`retainRatio`、`retainTokens` 与 `compactionRetries` 保持原义。此前每步以 `summary is not smaller than the shadowed content` 失败的路由，现在会以让位后的尾部压缩，或告警一次后跳过。
3. 确认：在紧凑会话中观察 profile 日志中每个路由出现一次的 `skips a degenerate shadowed span`，并确认长会话不再每轮重复相同的压缩失败。
