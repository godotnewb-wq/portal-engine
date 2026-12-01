import { useState } from 'react'
import { firstName } from '@engine/core'
import { characterById, type Pack } from '@engine/pack'
import {
  clockOf,
  moves,
  outsideText,
  peopleHere,
  placeOfPlayer,
  stopNow,
  untilWords,
  vehiclesAt,
  waitOptions,
  type GameState,
  type WaitFor
} from '@engine/state'
import { Button } from './Button'
import { MapView } from './MapView'

/** The picture's URL in the app: the pack-asset route serves files inside the playing pack (audit S6). */
const pictureUrl = (packId: string, path: string) => `pack-asset://${packId}/${path.split('/').map(encodeURIComponent).join('/')}`

/**
 * The place view (time and travel §6, Milestone 6 task 8): where the player is between scenes. The place's picture
 * (a placeholder with its description until a pack has pictures; runtime art is Milestone 14), the clock, who is here
 * now (the party, anyone going along, and everyone the schedules put here, over the cast cap too; strangers by their
 * look), and **Talk**, **Wait**, **Go**, **Sleep** (at home), **Save** and **Title**. Arriving never starts a scene by
 * itself.
 */
export function PlaceView({
  content,
  state,
  error,
  note,
  busy,
  onTalk,
  onWait,
  onGo,
  onSleep,
  onSave,
  onTitle
}: {
  content: Pack
  state: GameState
  error?: string
  /** What the last wait or trip came to, e.g. "You waited 35 minutes. Ada arrived." */
  note?: string
  busy?: boolean
  onTalk: () => void
  onWait: (wait: WaitFor) => void
  onGo: (placeId: string) => void
  onSleep: () => void
  onSave: () => void
  onTitle: () => void
}) {
  const [mapOpen, setMapOpen] = useState(false)
  const [waitOpen, setWaitOpen] = useState(false)
  const [pictureFailed, setPictureFailed] = useState(false)
  const place = placeOfPlayer(content, state)
  const location = place?.location
  const where = [place?.region?.label ?? place?.region?.title, place?.tier?.label ?? place?.tier?.title].filter(Boolean).join(', ')
  const home = content.player.home !== undefined && location?.id === content.player.home
  const people = peopleHere(content, state)
  const going = new Map(state.accompanying.map((a) => [a.id, a.reason]))
  const waits = waitOpen ? waitOptions(content, state) : []
  // Places that move (task 5b): vehicles standing here to board, or, on board, where it is and the stop to get off at.
  const toBoard = vehiclesAt(content, state, state.at)
  const onBoard = moves(content, state.at)
  const stop = onBoard ? stopNow(content, state) : undefined
  const outside = onBoard ? outsideText(content, state, state.at) : undefined
  return (
    <div className="screen place">
      <header className="place-header">
        <h1>{location?.name ?? state.at}</h1>
        {where && <p className="muted">{where}</p>}
        <p className="clock">{clockOf(state)}</p>
        {outside && <p className="muted">{outside}</p>}
      </header>
      <div className="place-picture">
        {location?.picture && !pictureFailed ? (
          <img src={pictureUrl(content.manifest.id, location.picture)} alt={location.name} onError={() => setPictureFailed(true)} />
        ) : (
          <p className="place-description">{location?.description}</p>
        )}
      </div>
      <section className="place-people">
        <h2>Here now</h2>
        {people.length === 0 ? (
          <p className="muted">No one you could talk to.</p>
        ) : (
          <ul>
            {people.map((p) => (
              <li key={p.id} title={p.known ? characterById(content, p.id)?.name : undefined}>
                {p.known ? p.shown : <span className="stranger">{p.shown}</span>}
                {p.why === 'party' && <span className="tag">with you</span>}
                {p.why === 'going along' && <span className="tag">going along: {going.get(p.id)}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
      {(toBoard.length > 0 || stop) && (
        <div className="row">
          {toBoard.map((v) => (
            <Button key={v.id} onClick={() => onGo(v.id)} disabled={busy} title="It stands here now, doors open">
              Board {v.location?.name}
            </Button>
          ))}
          {stop && (
            <Button onClick={() => onGo(stop.id)} disabled={busy} title="It stands there now, doors open">
              Get off at {stop.location?.name}
            </Button>
          )}
        </div>
      )}
      {note && <p className="place-note">{note}</p>}
      {waitOpen && (
        <section className="place-wait">
          <h2>Wait…</h2>
          <div className="row">
            {waits.map((w) => (
              <Button
                key={w.label}
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setWaitOpen(false)
                  onWait(w.for)
                }}
                title={`Until ${untilWords(w.until)}, or until someone arrives`}
              >
                {w.label}
              </Button>
            ))}
            <Button size="sm" variant="ghost" onClick={() => setWaitOpen(false)}>
              Never mind
            </Button>
          </div>
        </section>
      )}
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
      <div className="menu row">
        <Button variant="primary" onClick={onTalk} disabled={busy || people.length === 0} title="Start a scene with whoever is here">
          Talk
        </Button>
        <Button onClick={() => setWaitOpen((o) => !o)} disabled={busy} title="Wait a while, until a time, or for someone">
          Wait…
        </Button>
        <Button onClick={() => setMapOpen(true)} disabled={busy || onBoard} title={onBoard ? 'Get off first' : 'Go somewhere you know'}>
          Go…
        </Button>
        {home && (
          <Button onClick={onSleep} disabled={busy} title="Sleep until morning">
            Sleep
          </Button>
        )}
        <Button onClick={onSave} disabled={busy}>
          Save
        </Button>
        <Button variant="ghost" onClick={onTitle}>
          Title
        </Button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  )
}

/** A wait's result in words, naming who arrived by how the player knows them. */
export function waitNote(content: Pack, state: GameState, minutes: number, arrived: string[]): string {
  const name = (id: string) =>
    state.lastSeen[id] !== undefined || state.named.includes(id) ? firstName(characterById(content, id)?.name ?? id) : 'someone'
  const took = minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} minutes`
  return `You waited ${took}.${arrived.length > 0 ? ` ${arrived.map(name).join(', ')} arrived.` : ''}`
}
