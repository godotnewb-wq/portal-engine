import { entryById, MAX_LOCATION_LAYER, type CodexEntry } from '@engine/codex'
import type { Location } from '@engine/world'
import type { Pack } from './content'

/**
 * A place on the map (time and travel §3, §5): a codex location at the map's last layer, the region and tier above it,
 * and its scene file when it has one. Only a place with a scene file can host a scene. Its id is the codex id,
 * `location.<tier>.<region>.<place>`; a scene file's own id is the last part.
 */
export interface Place {
  id: string
  entry: CodexEntry
  region?: CodexEntry
  tier?: CodexEntry
  location?: Location
}

/** The codex id of a scene file's place: its parent region's id and its own. A scene file with no parent has none. */
export const placeIdOf = (location: Pick<Location, 'id' | 'parent'>): string | undefined =>
  location.parent ? `${location.parent}.${location.id}` : undefined

const built = new WeakMap<Pack, { list: Place[]; byId: Map<string, Place>; byLocation: Map<string, Place> }>()

function placeIndex(pack: Pack) {
  let index = built.get(pack)
  if (index) return index
  const scenes = new Map(pack.locations.flatMap((l) => (placeIdOf(l) ? [[placeIdOf(l)!, l] as const] : [])))
  const list = pack.codex
    .filter((e) => e.kind === 'location' && e.layer === MAX_LOCATION_LAYER)
    .map((entry): Place => {
      const parts = entry.id.split('.')
      const region = entryById(pack.codex, parts.slice(0, -1).join('.'))
      const tier = entryById(pack.codex, parts.slice(0, 2).join('.'))
      const location = scenes.get(entry.id)
      return { id: entry.id, entry, ...(region && { region }), ...(tier && { tier }), ...(location && { location }) }
    })
    .sort((a, b) => a.id.localeCompare(b.id))
  index = {
    list,
    byId: new Map(list.map((p) => [p.id, p])),
    byLocation: new Map(list.flatMap((p) => (p.location ? [[p.location.id, p] as const] : [])))
  }
  built.set(pack, index)
  return index
}

/** Every place on the pack's map, by codex id. */
export const places = (pack: Pack): Place[] => placeIndex(pack).list
export const placeById = (pack: Pack, id: string): Place | undefined => placeIndex(pack).byId.get(id)
/** The place a scene file is for, by the scene file's id. */
export const placeOfLocation = (pack: Pack, locationId: string): Place | undefined => placeIndex(pack).byLocation.get(locationId)
