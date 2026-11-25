export interface AppLayerRule {
  app: string
  name: string
  layer: number
}

export interface RuleSnapshot {
  revision: number
  rules: AppLayerRule[]
}

export interface RuleDifference {
  app: string
  name: string
  helper: number | undefined
  mine: number | undefined
}

export function diffAppRules(helper: ReadonlyMap<string, AppLayerRule>, mine: ReadonlyMap<string, AppLayerRule>): RuleDifference[] {
  const differences: RuleDifference[] = []
  for (const [app, theirs] of helper) {
    const yours = mine.get(app)
    if (theirs.layer !== yours?.layer) {
      differences.push({ app, name: yours?.name ?? theirs.name, helper: theirs.layer, mine: yours?.layer })
    }
  }
  for (const [app, yours] of mine) {
    if (!helper.has(app)) differences.push({ app, name: yours.name, helper: undefined, mine: yours.layer })
  }
  return differences
}

/** Apply only local edits, including deletions, to the latest helper rules. */
export function mergeAppRules(base: ReadonlyMap<string, AppLayerRule>, mine: ReadonlyMap<string, AppLayerRule>, helper: ReadonlyMap<string, AppLayerRule>): Map<string, AppLayerRule> {
  const merged = new Map(helper)
  for (const [app, rule] of mine) {
    if (base.get(app)?.layer !== rule.layer) merged.set(app, rule)
  }
  for (const app of base.keys()) {
    if (!mine.has(app)) merged.delete(app)
  }
  return merged
}
