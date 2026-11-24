import { describe, expect, it } from 'vitest'
import { diffAppRules, mergeAppRules, type AppLayerRule } from './appRules'

function rules(...entries: [string, number][]): Map<string, AppLayerRule> {
  return new Map(entries.map(([app, layer]) => [app, { app, name: app, layer }]))
}

describe('diffAppRules', () => {
  it('reports changed, removed, and added rules without treating layer zero as absent', () => {
    const helper = rules(['Editor', 1], ['Terminal', 0], ['Browser', 2])
    const mine = rules(['Editor', 0], ['Browser', 2], ['Mail', 3])
    expect(diffAppRules(helper, mine)).toEqual([
      { app: 'Editor', name: 'Editor', helper: 1, mine: 0 },
      { app: 'Terminal', name: 'Terminal', helper: 0, mine: undefined },
      { app: 'Mail', name: 'Mail', helper: undefined, mine: 3 },
    ])
  })
})

describe('mergeAppRules', () => {
  it('keeps local edits while preserving unrelated helper additions, edits and removals', () => {
    const base = rules(['Editor', 0], ['Terminal', 2], ['Browser', 1], ['Finder', 7])
    const mine = rules(['Editor', 3], ['Browser', 1], ['Finder', 7], ['Mail', 1])
    const helper = rules(['Editor', 5], ['Terminal', 6], ['Browser', 4], ['Music', 2])
    const result = mergeAppRules(base, mine, helper)
    expect(result).toEqual(rules(['Editor', 3], ['Browser', 4], ['Music', 2], ['Mail', 1]))
    expect(helper).toEqual(rules(['Editor', 5], ['Terminal', 6], ['Browser', 4], ['Music', 2]))
  })

  it('shows no differences when the helper independently made the same edit', () => {
    const base = rules(['Editor', 0])
    const mine = rules(['Editor', 3])
    const helper = rules(['Editor', 3], ['Music', 2])
    expect(diffAppRules(helper, mergeAppRules(base, mine, helper))).toEqual([])
  })
})
