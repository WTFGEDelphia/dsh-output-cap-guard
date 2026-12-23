---
kind: upgrade-guide
description: "被路由输出预留挤爆的压缩预算现在降级为窗口比例预算并对每个路由告警一次，而不再拒绝路由或跳过每一步。"
---

# 压缩预算降级：每路由告警一次并继续，而非拒绝路由

[English](guide.md) | 中文

## 变更

`dsh-compaction-basic` 由上下文窗口 `W`、路由请求的输出预留 `O` 与 `headroomTokens` `B` 推导压缩触发点：正常为 `floor(min(W × thresholdRatio, W − O − B))`。当 `O + B ≥ W` 时容量上限退化。此前这会在首次使用时拒绝该路由：自动压缩对每个路由目标告警一次 `step compaction failed ... leaving no pressure budget` 并跳过每一步；切换到此类目标即使命令历史很短也会以 `MODEL_SWITCH_COMPACTION_FAILED` 失败。

现在路由可以继续工作。解析出的 spec 报告 `pressureDegraded`，触发点回退为 `floor(W × thresholdRatio)`，比例保留回退为 `retainRatio × W`；显式 `retainTokens` 仍然优先，且仍对照触发点校验。服务对每个路由目标记录一条告警，写明预留、headroom、窗口与推导出的预算，并给出与旧报错相同的修复方向：调低有效请求 `maxTokens` 或压缩 `headroomTokens`，或为 adapter model 配置更大的 `contextWindow`。

## 迁移

1. 无需改键：`thresholdRatio`、`headroomTokens`、`retainRatio`、`retainTokens`、`modelPolicies` 含义不变。此前命中 `leaving no pressure budget` 的 profile 现在按窗口比例预算执行压缩。
2. 要在紧张路由上恢复容量推导预算，调低有效请求 `maxTokens`，或为该路由设置 `modelPolicies[].headroomTokens`，参见[包 README](../../../../packages/compaction/compaction-basic/README.zh.md#tuning-when-condensation-starts)。
3. 确认：在 profile 日志中观察 `degrades to window-ratio budgets`（每个路由一次），并确认压缩事件出现在 `floor(W × thresholdRatio)` 附近，而不是每步告警 `step compaction failed`。