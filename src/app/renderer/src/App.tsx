import { useEffect, useState } from 'react'
import type { GameState } from '@engine/state'
import type { Pack } from '@engine/pack'
import { clockOf, placeOfPlayer, tieQuestion, type WaitFor } from '@engine/state'
import type { WitnessReport } from '@engine/relationships'
import { latestSave, type SaveSummary } from '@engine/state'
import type { SceneEndDetails } from '@platform/logs'
import { Button } from './ui/Button'
import { PackPicker } from './ui/PackPicker'
import { SavesView } from './ui/SavesView'
import { PlaceView, waitNote } from './ui/PlaceView'
import { SceneView } from './ui/SceneView'
import { Settings } from './ui/Settings'
import { SummaryView } from './ui/SummaryView'

type Screen = 'picker' | 'title' | 'settings' | 'scene' | 'opening' | 'ending' | 'ties' | 'night' | 'summary' | 'place' | 'save' | 'load'

/**
 * Owns which screen is showing and the chosen pack, and shows the game as main's session has it (Milestone 6 task
 * 0b.7): every change to the game is a request to main, which answers with the game as it stands. The pack picker comes first, always (architecture §10).
 */
export function App() {
  const [screen, setScreen] = useState<Screen>('picker')
  const [content, setContent] = useState<Pack | null>(null)
  const [state, setState] = useState<GameState | null>(null)
  const [reports, setReports] = useState<WitnessReport[]>([])
  // The scene's end in detail (milestone 4d): the relationship calls' half from the first request, the memory calls' from the second.
  const [endDetails, setEndDetails] = useState<SceneEndDetails | undefined>(undefined)
  const [error, setError] = useState('')
  // A new scene, sleep or save is waiting for the last scene's end calls (task 9).
  const [settling, setSettling] = useState(false)
  // What the last wait came to, on the place view (task 8).
  const [note, setNote] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [saves, setSaves] = useState<SaveSummary[]>([])
  // Where the save and settings screens go back to.
  const [from, setFrom] = useState<Screen>('title')

  // The scene's close settles after the summary is shown (Milestone 6 task 9): its memories, the game with everything
  // applied, and the scene end's details arrive as a `closed` event; "Settling…" shows while a request waits for it.
  useEffect(
    () =>
      window.api.onSceneEvent((event) => {
        if (event.type === 'settling') setSettling(true)
        else if (event.type === 'settled') setSettling(false)
        else if (event.type === 'closed') {
          setReports(event.reports)
          setState((was) => (was && !was.scene ? event.state : was))
          setEndDetails((had) => ({ ...had, ...event.details }))
        }
      }),
    []
  )

  useEffect(() => {
    if (screen === 'title') window.api.listSaves().then(setSaves)
    // A log session runs from starting or loading a game until the title screen (milestone 2, A2).
    if (screen === 'title' || screen === 'picker') void window.api.endLog()
  }, [screen])

  /** A pack was picked: a fresh start in it, nothing carried over from another pack. */
  const choose = (pack: Pack) => {
    setContent(pack)
    setState(null)
    setError('')
    setScreen('title')
  }
  const changePack = () => {
    setContent(null)
    setState(null)
    setScreen('picker')
  }

  /** Play starts: a log session begins, saying what it started from. */
  const play = (from: string) => void window.api.beginLog(from)

  /** Shows the game as main has it after a request, or why the request failed. */
  const shown = (response: { ok: true; state: GameState } | { ok: false; error: string; state?: GameState }): GameState | undefined => {
    if (response.ok) {
      setState(response.state)
      return response.state
    }
    console.error(response.error)
    setError(response.error)
    if (response.state) setState(response.state)
    return undefined
  }

  /**
   * A new scene, its opening written (Milestone 5 task 8): where everyone is before the player says anything. If the
   * opening fails the scene starts anyway, with the plain opening.
   */
  const enterScene = async (start: () => Promise<{ ok: true; state: GameState } | { ok: false; error: string; state?: GameState }>) => {
    setError('')
    setScreen('opening')
    const response = await start()
    // A scene that couldn't start leaves the player where they were (Milestone 6 task 5), or at the title before a game.
    const game = shown(response) ?? (response.ok ? undefined : response.state)
    setScreen(game?.scene ? 'scene' : game ? 'place' : 'title')
  }
  const newGame = () => {
    if (!content) return
    play('new game')
    void enterScene(() => window.api.newGame())
  }

  const resume = (game: GameState, from = 'save') => {
    play(from)
    setState(game)
    setScreen(game.scene ? 'scene' : 'place')
  }
  const continueLatest = async () => {
    const latest = latestSave(saves)
    if (!latest) return
    const response = await window.api.loadGame(latest.slotId)
    if (response.ok) resume(response.state, `save ${latest.slotId}`)
    else setError(response.error)
  }
  const openSaves = (mode: 'save' | 'load') => {
    setFrom(screen)
    setScreen(mode)
  }
  const openSettings = () => {
    setFrom(screen)
    setScreen('settings')
  }

  /**
   * Next day (milestone 4b): the clock moves and the daily upkeep runs; older memories on one subject are merged before
   * the next scene. If merging fails, the day goes on without it.
   */
  const sleepOn = async () => {
    setScreen('night')
    setNote('')
    const response = await window.api.sleep()
    if (!response.ok) console.error('Sleep failed:', response.error)
    shown(response)
    // The morning, where the player is: nothing starts by itself (time and travel §6).
    setScreen('place')
  }

  /** Between scenes: going somewhere on the World Map (Milestone 6 task 5); the clock moves by the travel time. */
  const go = async (placeId: string) => {
    setError('')
    setNote('')
    shown(await window.api.travel(placeId))
  }

  /** Between scenes: waiting at the place, cut short when someone arrives (Milestone 6 task 8). */
  const wait = async (w: WaitFor) => {
    if (!content) return
    setError('')
    setWaiting(true)
    const response = await window.api.wait(w)
    setWaiting(false)
    const next = shown(response)
    if (next && response.ok) setNote(waitNote(content, next, response.minutes, response.arrived))
  }

  /**
   * Closing a scene where nothing was said needs no calls. Otherwise every witness first says how the scene moved them
   * and what changed between people (milestone 4c); any change the player must agree to is asked next, so memories
   * match the answer; then every witness writes what they remember. A failed first half changes nothing, and the scene
   * still ends.
   */
  const endScene = async () => {
    if (!state?.scene) return
    setError('')
    if (state.scene.turns.length === 0) {
      shown(await window.api.leaveScene())
      setScreen('place')
      return
    }
    setScreen('ending')
    setEndDetails(undefined)
    const checked = await window.api.sceneTies()
    if (checked.ok && checked.details) setEndDetails(checked.details)
    const next = checked.ok ? checked.state : (checked.state ?? state)
    if (!checked.ok) console.error('Relationship calls failed:', checked.error)
    setState(next)
    if (next.scene && next.scene.pendingTies.length > 0) setScreen('ties')
    else await summarize()
  }

  /** The player answers a relationship change waiting for them; once none are left, the summaries run. */
  const answer = async (accepted: boolean) => {
    const next = shown(await window.api.answerTie(accepted))
    if (next?.scene && next.scene.pendingTies.length === 0) {
      setScreen('ending')
      void summarize()
    }
  }

  const summarize = async () => {
    const response = await window.api.sceneEnd()
    if (response.ok) {
      setState(response.state)
      setReports(response.reports)
      const end = response.details
      if (end) setEndDetails((had) => ({ ...had, ...end }))
      setScreen('summary')
    } else {
      setError(response.error)
      if (response.state) setState(response.state)
      setScreen('scene')
    }
  }

  if (screen === 'settings') return <Settings pack={content} onClose={() => setScreen(from)} />
  if (screen === 'picker' || !content) return <PackPicker onChosen={choose} onSettings={openSettings} />
  if (screen === 'save' || screen === 'load') {
    return <SavesView mode={screen} state={state ?? undefined} onLoaded={(game) => resume(game)} onClose={() => setScreen(from)} />
  }
  if (screen === 'opening') {
    return (
      <div className="screen title">
        <p className="tagline">{settling ? 'Settling…' : 'Setting the scene…'}</p>
      </div>
    )
  }
  if (screen === 'night') {
    return (
      <div className="screen title">
        <p className="tagline">{settling ? 'Settling…' : 'The night passes…'}</p>
      </div>
    )
  }
  if (screen === 'ties' && content && state?.scene?.pendingTies[0]) {
    return (
      <div className="screen title">
        <p className="tagline">Before you go…</p>
        <p>{tieQuestion(content, state.scene.pendingTies[0])}</p>
        <div className="menu">
          <Button variant="primary" onClick={() => void answer(true)}>
            Yes
          </Button>
          <Button variant="ghost" onClick={() => void answer(false)}>
            No
          </Button>
        </div>
      </div>
    )
  }
  if (screen === 'ending') {
    return (
      <div className="screen title">
        <p className="tagline">Everyone takes something away from tonight…</p>
      </div>
    )
  }
  if (screen === 'summary' && content && state) {
    return (
      <SummaryView
        content={content}
        reports={reports}
        {...(endDetails && { details: endDetails })}
        {...(state && { clock: clockOf(state) })}
        onContinue={() => setScreen('place')}
      />
    )
  }
  if (screen === 'place' && content && state && !state.scene) {
    return (
      <PlaceView
        content={content}
        state={state}
        {...(error && { error })}
        {...(note && { note })}
        busy={waiting}
        onTalk={() => void enterScene(() => window.api.enterScene())}
        onWait={(w) => void wait(w)}
        onGo={(id) => void go(id)}
        onSleep={() => void sleepOn()}
        onSave={() => openSaves('save')}
        onTitle={() => setScreen('title')}
      />
    )
  }
  if (screen === 'scene' && content && state?.scene) {
    return (
      <SceneView content={content} state={state} onState={setState} onEnd={endScene} onSave={() => openSaves('save')} endError={error} />
    )
  }

  const latest = latestSave(saves)
  const hereName = state ? (placeOfPlayer(content, state)?.location?.name ?? '') : ''
  return (
    <div className="screen title">
      <h1 className="logo">{content.manifest.ui.title ?? content.manifest.name}</h1>
      <p className="tagline">{content.manifest.ui.tagline}</p>
      <div className="menu">
        {state?.scene && (
          <Button variant="primary" onClick={() => (play('continue'), setScreen('scene'))}>
            Continue
          </Button>
        )}
        {!state && latest && (
          <Button variant="primary" onClick={continueLatest}>
            Continue
          </Button>
        )}
        {state && !state.scene && (
          <Button variant="primary" onClick={() => (play('continue'), setScreen('place'))}>
            Back to {hereName}
          </Button>
        )}
        <Button onClick={newGame} disabled={!content}>
          New game
        </Button>
        {state && <Button onClick={() => openSaves('save')}>Save game</Button>}
        <Button onClick={() => openSaves('load')} disabled={saves.length === 0}>
          Load game
        </Button>
        <Button onClick={openSettings}>Settings</Button>
        <Button variant="ghost" onClick={changePack}>
          Change game
        </Button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  )
}
