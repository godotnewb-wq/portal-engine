import { useState } from 'react'
import { firstName } from '@engine/core'
import { characterById, type Pack } from '@engine/pack'
import { clockOf, placeOfPlayer, type GameState } from '@engine/state'
import { Button } from './Button'
import { MapView } from './MapView'

/**
 * Where the player is between scenes (Milestone 6 task 5): a plain stand-in for task 8's place view, with the place,
 * the clock and who is going along, and what the player can do from here. Arriving never starts a scene by itself:
 * **Look around** starts one with whoever is here. Task 8 replaces this with the full view (who is here, Wait, Sleep).
 */
export function PlaceView({
  content,
  state,
  error,
  onLookAround,
  onGo,
  onNextDay,
  onSave,
  onTitle
}: {
  content: Pack
  state: GameState
  error?: string
  onLookAround: () => void
  onGo: (placeId: string) => void
  onNextDay: () => void
  onSave: () => void
  onTitle: () => void
}) {
  const [mapOpen, setMapOpen] = useState(false)
  const place = placeOfPlayer(content, state)
  const where = [place?.region?.label ?? place?.region?.title, place?.tier?.label ?? place?.tier?.title].filter(Boolean).join(', ')
  const going = state.accompanying.map((a) => `${firstName(characterById(content, a.id)?.name ?? a.id)} (${a.reason})`)
  return (
    <div className="screen title">
      <h1>{place?.location?.name ?? state.at}</h1>
      {where && <p className="muted">{where}</p>}
      <p className="clock">{clockOf(state)}</p>
      {place?.location && <p className="place-description">{place.location.description}</p>}
      {going.length > 0 && <p className="muted">Going along with you: {going.join(', ')}</p>}
      {mapOpen && (
        <MapView
          content={content}
          state={state}
          onClose={() => setMapOpen(false)}
          onGo={(id) => {
            setMapOpen(false)
            onGo(id)
          }}
        />
      )}
      <div className="menu">
        <Button variant="primary" onClick={onLookAround} title="Start a scene with whoever is here">
          Look around
        </Button>
        <Button onClick={() => setMapOpen(true)} title="Go somewhere you know">
          Go…
        </Button>
        {/* Next day stays until task 8's Sleep (at home) replaces it. */}
        <Button onClick={onNextDay}>Next day</Button>
        <Button onClick={onSave}>Save game</Button>
        <Button variant="ghost" onClick={onTitle}>
          Title
        </Button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  )
}
