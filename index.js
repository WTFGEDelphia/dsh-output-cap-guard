/**
 * Output-cap policy plugin.
 *
 * Projects the configured per-model output-token caps into the provider rows
 * that declare those routes, then scans every registered route and warns when
 * `contextWindow − effective output cap − headroomTokens ≤ 0`: the condition
 * that leaves compaction-basic no pressure budget and truncates replies once
 * the context fills.
 */
import z from '@deepseek-ai/schemastery'

/** Plugin name as registered by the bundle patch. */
export const name = 'output-cap-guard'

/** Hard service dependencies: the model runtime and the profile row editor. */
export const inject = ['llm', 'configEditor']

/** Row config: per-route output caps and the compaction headroom to check against. */
export const Config = z.object({
  caps: z.array(z.object({
    provider: z.string(),
    model: z.string(),
    maxTokens: z.number().step(1).min(1),
  })).default([]),
  headroomTokens: z.number().step(1).min(1).default(65536),
})

/** Read the `providers` record of one written layer, when present. */
function providersOf(layer) {
  if (layer === null || typeof layer !== 'object') return undefined
  const providers = /** @type {Record<string, unknown>} */ (layer).providers
  return providers !== null && typeof providers === 'object'
    ? /** @type {Record<string, Record<string, unknown>>} */ (providers)
    : undefined
}

/** The composed providers record a row would resolve to, when it declares one. */
function rowProviders(row) {
  return providersOf(row.override) ?? providersOf(row.inherited)
}

/** Whether one cap already matches the row's current value, so no write is needed. */
function capSatisfied(providers, cap) {
  const profile = providers?.[cap.provider]
  if (profile === undefined) return false
  const models = Array.isArray(profile.models) ? profile.models : []
  const entry = models.find((model) => model?.id === cap.model)
  if (entry !== undefined) return entry.maxTokens === cap.maxTokens
  const overrides = profile.modelOverrides ?? {}
  return overrides[cap.model]?.maxTokens === cap.maxTokens
}

/**
 * Project configured caps into their provider rows, then warn on tight routes.
 *
 * Runs detached from the fiber: `editRow` reconciles through the Loader, which
 * waits for the editing fiber to finish, so awaiting it inside `apply` would
 * deadlock the row in `loading`.
 * @param ctx Plugin context with `llm` and `configEditor` injected.
 * @param config Validated row config: the caps table and the headroom budget.
 */
export function apply(ctx, config) {
  void (async () => {
    try {
      await projectCaps(ctx, config)
      await scanRoutes(ctx, config)
    } catch (error) {
      ctx.logger.warn(
        `output-cap-guard: startup pass failed: `
        + `${error instanceof Error ? error.message : String(error)}`,
      )
    }
  })()
}

/** Project every configured cap into the profile row that declares its route. */
async function projectCaps(ctx, config) {
  const rows = ctx.configEditor.configuration()
  const byEntry = new Map()
  for (const cap of config.caps) {
    const owner = rows.find((row) => {
      const providers = rowProviders(row)
      return providers !== undefined && cap.provider in providers
    })
    if (owner === undefined) {
      ctx.logger.warn(
        `output-cap-guard: no profile row declares provider "${cap.provider}" — `
        + `cap for ${cap.provider}/${cap.model} not projected`,
      )
      continue
    }
    if (capSatisfied(rowProviders(owner), cap)) continue
    const caps = byEntry.get(owner.entry) ?? []
    caps.push(cap)
    byEntry.set(owner.entry, caps)
  }

  for (const [entry, caps] of byEntry) {
    try {
      await ctx.configEditor.editRow(entry, (current) => {
        const next = { ...current }
        const providers = { ...(next.providers ?? {}) }
        for (const cap of caps) {
          const profile = { ...(providers[cap.provider] ?? {}) }
          const models = Array.isArray(profile.models) ? profile.models : undefined
          const index = models?.findIndex((model) => model?.id === cap.model) ?? -1
          if (models !== undefined && index >= 0) {
            const list = [...models]
            list[index] = { ...list[index], maxTokens: cap.maxTokens }
            profile.models = list
          } else {
            const overrides = profile.modelOverrides ?? {}
            const existing = overrides[cap.model] ?? {}
            profile.modelOverrides = {
              ...overrides,
              [cap.model]: { ...existing, maxTokens: cap.maxTokens },
            }
          }
          providers[cap.provider] = profile
        }
        next.providers = providers
        return next
      })
      ctx.logger.info(
        `output-cap-guard: projected ${caps.length} output cap(s) into provider row `
        + `"${entry.id}"`,
      )
    } catch (error) {
      ctx.logger.warn(
        `output-cap-guard: editRow failed for provider row "${entry.id}": `
        + `${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
}

/** Resolve every registered route and warn when the pressure budget is non-positive. */
async function scanRoutes(ctx, config) {
  for (const provider of ctx.llm.listProviders()) {
    let models
    try {
      models = await ctx.llm.listModels(provider.id)
    } catch (error) {
      ctx.logger.warn(
        `output-cap-guard: listModels failed for provider "${provider.id}": `
        + `${error instanceof Error ? error.message : String(error)}`,
      )
      continue
    }
    for (const model of models) {
      let info
      try {
        info = await ctx.llm.resolveModelInfo(provider.id, model.id)
      } catch {
        continue
      }
      const window = info.context?.contextWindow
      if (window === undefined) continue
      const reserved = info.defaultMaxTokens ?? 0
      const budget = window - reserved - config.headroomTokens
      if (budget <= 0) {
        ctx.logger.warn(
          `output-cap-guard: tight route ${provider.id}/${model.id}: context window `
          + `${window} − output cap ${reserved} − headroom ${config.headroomTokens} `
          + `leaves ${budget} pressure budget; compaction-basic degrades this route `
          + `to window-ratio budgets`,
        )
      }
    }
  }
}
