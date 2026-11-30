import { useEffect } from 'react'
import { firstName } from '@engine/core'
import { characterById, type Pack } from '@engine/pack'
import { worldMap, type GameState, type KnownHaunt, type MapNode } from '@engine/state'
import { DAYS, dayName, type Day } from '@engine/time'
import { Button } from './Button'

const short = (d: string) => dayName(d as Day).slice(0, 3)

/** A haunt's days in a few words: "daily", "weekdays", "Tue, Thu", or a run of three or more as "Tue–Sun". */
function daysWords(days: KnownHaunt['haunt']['days']): string {
  if (days === undefined) return 'daily'
  if (typeof days === 'string') return days
  const runs: Day[][] = []
  for (const d of DAYS.filter((x) => days.includes(x))) {
    const last = runs.at(-1)
    if (last && DAYS.indexOf(last.at(-1)!) === DAYS.indexOf(d) - 1) last.push(d)
    else runs.push([d])
  }
  return runs.map((r) => (r.length >= 3 ? `${short(r[0]!)}–${short(r.at(-1)!)}` : r.map(short).join(', '))).join(', ')
}

/** When a haunt is: its days and its hours. */
const when = ({ haunt }: KnownHaunt): string => `${daysWords(haunt.days)}, ${haunt.from}–${haunt.to}`

function Place({ content, node }: { content: Pack; node: MapNode }) {
  return (
    <li className={`map-place${node.here ? ' here' : ''}`}>
      <span className="name">{node.name}</span>
      {node.here && <span className="tag">you are here</span>}
      {node.home && <span className="tag">home</span>}
      {node.haunts.length > 0 && (
        <ul className="map-haunts">
          {node.haunts.map((h, i) => (
            <li key={i}>
              {firstName(characterById(content, h.who)?.name ?? h.who)} · {when(h)}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/**
 * The World Map (Milestone 6 task 4; time and travel §3): the tiers, regions and places the player has discovered,
 * and nothing else. Where the player is and their home are marked, and each place lists the haunts the player knows
 * there (*proposed*). Going somewhere from it comes with travel (task 5). Escape closes it.
 */
export function MapView({ content, state, onClose }: { content: Pack; state: GameState; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  const tiers = worldMap(content, state)
  return (
    <div className="details-overlay" onClick={onClose}>
      <div className="details-frame map" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <header>
          <strong>{content.setting.name}</strong>
          <span className="spacer" />
          <Button size="sm" variant="ghost" onClick={onClose} title="Close (Esc)">
            Close
          </Button>
        </header>
        <div className="details-body map-body">
          {tiers.map((tier) => (
            <section key={tier.id} className="map-tier">
              <h2>{tier.name}</h2>
              {tier.children.length === 0 && <p className="muted">Nowhere here you know yet.</p>}
              <div className="map-regions">
                {tier.children.map((region) => (
                  <div key={region.id} className="map-region">
                    <h3>{region.name}</h3>
                    {region.children.length === 0 && <p className="muted">Nowhere here you know yet.</p>}
                    <ul>
                      {region.children.map((p) => (
                        <Place key={p.id} content={content} node={p} />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
