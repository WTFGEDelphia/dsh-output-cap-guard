# dsh-output-cap-guard

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 输出上限策略插件：声明各模型输出 token 上限，启动时投影到提供方路由，并对没有压缩余量预算的紧张路由告警。

## 为什么需要

部分网关会把模型输出上限自动填充成（接近）整个上下文窗口。压缩把该上限当作每条请求的预留补全预算，于是 `窗口 − 上限 − 余量 ≤ 0` 时没有压力预算：自动压缩被跳过，上下文涨满后回答反复截断（`turn/end max-tokens`）。给输出上限一个合理值即可恢复压力预算，让压缩在健康水位触发。

## 做了什么

- **投影** —— 激活时把每条配置的上限写入声明该路由的 profile 行：路由列出了该模型就写 `models[]` 条目，否则写 `modelOverrides`（缺失时新建）。已匹配的上限直接跳过，因此无变化的激活不会重放行。
- **启动扫描** —— 解析并检查每条已注册路由：`窗口 − 生效输出上限 − headroomTokens ≤ 0` 产生一条点名路由与数字的告警；compaction-basic 会把这类路由降级为窗口比例预算。

## 压缩段尺度

恢复压力预算只是截断修复的一半。反复压缩把表面推到保留地板附近后，被遮蔽段可能计价低于任何带框摘要，compaction-basic 会每轮失败。随 `compaction-span-scale` 变更（harness `v0.3.0-rc.3`），compaction-basic 会把保留地板让位到已计价表面的一半，仍退化的段跳过一次并告警，而不是每轮失败；`minShadowedSpanTokens`（默认 `2048`）是值得摘要的最小段计价。

## 配置

```yaml
- id: output-cap-guard
  name: dsh-output-cap-guard
  config:
    caps:
      - provider: qwen4-6530
        model: qwen4-35b-a3b
        maxTokens: 32768
    headroomTokens: 65536
```

- `caps` —— `{ provider, model, maxTokens }` 条目。`provider` 是提供方行 `providers` 记录里的路由键（例如 `qwen4-6530`）；`model` 是精确模型 id；`maxTokens` 为正整数。
- `headroomTokens` —— 检查路由时在输出上限之外预留的压缩余量（默认 `65536`）。

行配置变化时会重新扫描。以上例在 262,144 上下窗口下：`262144 − 32768 − 65536 = 163840` 压力预算，压缩约在 62% 水位触发，而不是降级。

## 安装

通过插件管理器安装本目录（Plugins → Add plugin → 本地目录），或克隆后作为 bundle 加入 DSH profile。[docs/DETAIL.md](docs/DETAIL.md) 载有完整行为约定，包括投影优先级与已知限制。

## 许可

MIT
