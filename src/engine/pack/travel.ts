import type { Pack } from './content'
import type { Place } from './places'

/**
 * How long getting from one place to another takes (time and travel §3, Milestone 6 task 5), from the ruleset's
 * `travel`: within a region, to another region in the same tier, or between tiers along the pack's table of
 * neighbouring tiers, adding up the hops. Undefined when the way isn't in the table, or a place has no tier.
 */
export function travelMinutes(pack: Pack, from: Place, to: Place): number | undefined {
  const t = pack.ruleset.travel
  if (from.id === to.id) return 0
  if (!from.tier || !to.tier) return undefined
  if (from.tier.id === to.tier.id) return from.region && from.region.id === to.region?.id ? t.region : t.tier
  return tierMinutes(pack, tierIdOf(from.tier.id), tierIdOf(to.tier.id))
}

/** Whether going from one place to the other leaves the tier, which ends a scene (time and travel §3). */
export const crossesTier = (from: Place, to: Place): boolean => from.tier?.id !== to.tier?.id

/** A tier's id in the setting and the ruleset, from its codex id: `location.uplands` is `uplands`. */
const tierIdOf = (codexId: string): string => codexId.replace(/^location\./, '')

/** The shortest way along the table's hops between two tiers, in minutes; the tables are a handful of hops. */
function tierMinutes(pack: Pack, from: string, to: string): number | undefined {
  const best = new Map<string, number>([[from, 0]])
  const open = [from]
  while (open.length > 0) {
    open.sort((a, b) => best.get(a)! - best.get(b)!)
    const at = open.shift()!
    if (at === to) return best.get(at)
    for (const { tiers, minutes } of pack.ruleset.travel.between) {
      const next = tiers[0] === at ? tiers[1] : tiers[1] === at ? tiers[0] : undefined
      if (next === undefined) continue
      const via = best.get(at)! + minutes
      if (via < (best.get(next) ?? Infinity)) {
        if (!best.has(next)) open.push(next)
        best.set(next, via)
      }
    }
  }
  return undefined
}
