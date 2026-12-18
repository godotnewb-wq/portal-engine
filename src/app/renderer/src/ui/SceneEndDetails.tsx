import { useState } from 'react'
import { feelingLabel } from '@engine/characters'
import type { Pack } from '@engine/pack'
import type { SceneEndDetails as Details } from '@platform/logs'
import { CallList, DetailsOverlay, NotRecorded, type DetailsTab } from './DetailsOverlay'

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`)

/**
 * The scene's end in detail (milestone 4d, decided 2026-11-19, user): what each witness's relationship call said and
 * why, the ties stated and how they settled, the player's answers, what each witness took into memory, and the calls.
 * A developer view like Turn details, so feelings the summary screen keeps hidden show here.
 */
export function SceneEndDetails({ content, details, onClose }: { content: Pack; details: Details; onClose: () => void }) {
  const [tab, setTab] = useState('people')
  return <DetailsOverlay title="The scene's end" tab={tab} onTab={setTab} onClose={onClose} tabs={sceneEndTabs(content, details)} />
}

/** The overlay's tabs for a scene's end; exported so each tab can be tested on its own (milestone 4d task 3). */
export function sceneEndTabs(content: Pack, details: Details): DetailsTab[] {
  const name = (id: string) =>
    id === 'player' ? content.player.name : (content.characters.find((c) => c.id === id)?.name.split(' ')[0] ?? id)
  const meter = (id: string) => content.ruleset.meters.list.find((m) => m.id === id)?.name ?? id
  const ties = details.ties
  const end = details.end
  // Each witness's two calls, named for the Calls tab: the traces pair every witness with their call's id.
  const about = new Map([...(ties?.witnesses ?? []), ...(end?.witnesses ?? [])].map((w) => [w.callId, name(w.id)]))
  const failed = [...(ties?.witnesses ?? []), ...(end?.witnesses ?? [])].filter((w) => w.error).length
  const k = end?.knowledge
  const tabs: DetailsTab[] = [
    {
      id: 'people',
      label: 'People',
      count: ties?.witnesses.length ?? end?.witnesses.length ?? 0,
      render: () =>
        !ties ? (
          <NotRecorded what="The relationship calls didn't run (nothing was said), or this is a scene from before milestone 4c." />
        ) : (
          <div className="people-cards">
            {ties.witnesses.map((w) => {
              const r = w.relationship
              const report = end?.witnesses.find((x) => x.id === w.id)?.report
              return (
                <section key={w.id} className="person-card">
                  <h3>{name(w.id)}</h3>
                  {!r ? (
                    <p className="warn">The call failed{w.error ? `: ${w.error}` : ''}; nothing changed for them.</p>
                  ) : (
                    <ul>
                      <li>
                        Toward {content.player.name}:{' '}
                        {Object.entries(r.delta)
                          .map(([k, v]) => `${meter(k)} ${signed(v)}`)
                          .join(', ') || 'unchanged'}
                        {report && (
                          <span className="muted">
                            {' '}
                            (
                            {Object.keys(report.after)
                              .map((k) => `${meter(k)} ${report.before[k]} → ${report.after[k]}`)
                              .join(', ')}
                            )
                          </span>
                        )}
                        <div className="muted">{r.reason}</div>
                      </li>
                      {r.others.map((o) => (
                        <li key={o.with}>
                          Toward {name(o.with)}:{' '}
                          {Object.entries(o.delta)
                            .map(([k, v]) => `${meter(k)} ${signed(v)}`)
                            .join(', ') || 'unchanged'}
                          <div className="muted">{o.reason}</div>
                        </li>
                      ))}
                      {r.feels && (
                        <li>
                          Mood: {String(r.feels.shade ?? '?')} {r.feels.intensity !== undefined && `(${String(r.feels.intensity)})`}
                          {typeof r.feels.reason === 'string' && <span className="muted"> — {r.feels.reason}</span>}
                        </li>
                      )}
                      {r.toward.map((f, i) => (
                        <li key={i}>
                          Carries toward {name(String(f.who ?? '?'))}: {String(f.shade ?? '?')}{' '}
                          {f.intensity !== undefined && `(${String(f.intensity)})`}
                          {typeof f.reason === 'string' && <span className="muted"> — {f.reason}</span>}
                        </li>
                      ))}
                      {r.resolved.length > 0 && <li>Settled a feeling toward {r.resolved.map(name).join(', ')}</li>}
                    </ul>
                  )}
                </section>
              )
            })}
          </div>
        )
    },
    {
      id: 'ties',
      label: 'Ties',
      count: (ties?.applied.length ?? 0) + (end?.answered?.length ?? 0),
      warn: (ties?.refused.length ?? 0) > 0,
      render: () =>
        !ties ? (
          <NotRecorded what="No relationship calls ran for this scene." />
        ) : (
          <>
            <section>
              <h3>
                Stated <small>(each witness, first-person)</small>
              </h3>
              {ties.stated.length > 0 ? (
                <ul>
                  {ties.stated.map((t, i) => (
                    <li key={i}>
                      {name(t.by)}: {name(t.with)} {t.now ? `is now my ${t.now}` : `is no longer my ${t.no_longer}`}{' '}
                      <span className="muted">— “{t.line}”</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">None.</p>
              )}
            </section>
            <section>
              <h3>Applied</h3>
              {ties.applied.length > 0 ? (
                <ul>
                  {ties.applied.map((e, i) => (
                    <li key={i}>
                      {name(e.from)} → {name(e.to)}: {[...e.added.map((x) => `+${x}`), ...e.ended.map((x) => `−${x}`)].join(' ')}
                      {e.word && ` (“${e.word}”)`}
                      {e.line && <span className="muted"> — “{e.line}”</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">None.</p>
              )}
            </section>
            <section>
              <h3>Asked of {content.player.name}</h3>
              {end?.answered && end.answered.length > 0 ? (
                <ul>
                  {end.answered.map((a, i) => (
                    <li key={i}>
                      {name(a.change.from)} → {name(a.change.to)}: {a.change.add ? `+${a.change.add}` : ''}{' '}
                      {a.change.end ? `−${a.change.end}` : ''} · <b>{a.accepted ? 'yes' : 'no'}</b>
                    </li>
                  ))}
                </ul>
              ) : ties.pending.length > 0 ? (
                <p className="muted">Asked, not yet answered.</p>
              ) : (
                <p className="muted">Nothing.</p>
              )}
            </section>
            {(ties.alone ?? []).length > 0 && (
              <section>
                <h3>One side only, no change</h3>
                <ul>
                  {ties.alone!.map((x, i) => (
                    <li key={i} className="muted">
                      {x}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {ties.refused.length > 0 && (
              <section>
                <h3>Refused</h3>
                <ul>
                  {ties.refused.map((x, i) => (
                    <li key={i} className="warn">
                      {x}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )
    },
    {
      id: 'memory',
      label: 'Memory',
      count: end?.witnesses.reduce((n, w) => n + (w.report?.memories.length ?? 0), 0) ?? 0,
      render: () =>
        !end ? (
          <NotRecorded what="The memory calls haven't run yet." />
        ) : (
          <div className="people-cards">
            {end.witnesses.map((w) => {
              const r = w.report
              return (
                <section key={w.id} className="person-card">
                  <h3>{name(w.id)}</h3>
                  {!r ? (
                    <p className="warn">No report{w.error ? `: ${w.error}` : ''}.</p>
                  ) : (
                    <ul>
                      {r.memories.map((m) => (
                        <li key={m.id}>
                          <span className="muted">({m.level})</span> {m.text}
                        </li>
                      ))}
                      {r.revisited.map((m) => (
                        <li key={m.id} className="muted">
                          Came back to {m.id}, now {m.level}
                        </li>
                      ))}
                      {r.memoryNotes.map((n, i) => (
                        <li key={i} className="muted">
                          Note: {n}
                        </li>
                      ))}
                      {r.heard.map((id) => (
                        <li key={id}>
                          Learned a secret: <code>{id}</code>
                        </li>
                      ))}
                      {r.learned.map((f, i) => (
                        <li key={i}>
                          {content.player.name} learned: {f}
                        </li>
                      ))}
                      {r.carried?.aftermath && <li>Carries: {feelingLabel(r.carried.aftermath)}</li>}
                      {r.carried?.toward.map((t) => (
                        <li key={t.toward}>
                          Carries toward {name(t.toward)}: {feelingLabel(t.feeling)}
                          {t.renewed && ' (renewed)'}
                          {t.repeat && (
                            <span className="muted">
                              {' '}
                              — repeat {t.repeat.count}: {t.repeat.meter} {signed(t.repeat.change)}
                            </span>
                          )}
                        </li>
                      ))}
                      {r.carried?.resolved.map((who) => (
                        <li key={who} className="muted">
                          Resolved toward {name(who)}
                        </li>
                      ))}
                      {r.error && <li className="warn">The memory call failed ({r.error}); a plain memory was kept.</li>}
                    </ul>
                  )}
                </section>
              )
            })}
          </div>
        )
    },
    {
      id: 'knowledge',
      label: 'Knowledge',
      count: k
        ? k.outcome.marks.length + (k.outcome.admissions?.length ?? 0) + (k.outcome.splits?.length ?? 0) + (k.outcome.changes?.length ?? 0)
        : 0,
      warn: !!k?.outcome.failed || (k?.refused.length ?? 0) > 0,
      render: () =>
        !k ? (
          <NotRecorded what="No knowledge audit for this scene (it hasn't run, or the log is from before Milestone 6.6)." />
        ) : (
          <>
            {k.outcome.failed && (
              <p className="warn">The audit failed ({k.outcome.failed}): only the director's settlements were applied.</p>
            )}
            <section>
              <h3>
                Heard <small>(marks the audit confirmed or found)</small>
              </h3>
              {k.outcome.marks.length === 0 ? (
                <p className="muted">None.</p>
              ) : (
                <ul>
                  {k.outcome.marks.map((m, i) => (
                    <li key={i}>
                      <code>{m.entry}</code> at {m.passage}, {m.degree}
                      {m.from === 'missed' && ' (missed by the bookkeeper)'}
                      {m.words && <span className="muted">: “{m.words}”</span>}
                    </li>
                  ))}
                </ul>
              )}
              {k.unconfirmed.length > 0 && <p className="muted">Left unconfirmed: {k.unconfirmed.join(', ')}</p>}
            </section>
            {(k.director ?? []).length + k.outcome.settled.length + (k.outcome.proofs ?? []).length > 0 && (
              <section>
                <h3>Rumors settled</h3>
                <ul>
                  {(k.director ?? []).map((x) => (
                    <li key={x.entry}>
                      <code>{x.entry}</code> {x.result === 'confirmed' ? 'true' : 'false'}, by the director
                    </li>
                  ))}
                  {(k.outcome.proofs ?? []).map((x, i) => (
                    <li key={`p${i}`}>
                      Proof of <code>{x.ref ?? x.entry}</code> ({x.result === 'confirmed' ? 'true' : 'false'}) at {x.passages.join(', ')}:{' '}
                      {x.answer}
                    </li>
                  ))}
                  {k.outcome.settled.map((x, i) => (
                    <li key={i}>
                      <code>{x.entry}</code> {x.result === 'confirmed' ? 'true' : 'false'}, shown at {x.passage}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {(k.outcome.admissions ?? []).length + (k.outcome.splits ?? []).length + (k.outcome.changes ?? []).length > 0 && (
              <section>
                <h3>New in the pool</h3>
                <ul>
                  {(k.outcome.admissions ?? []).map((a, i) => (
                    <li key={`a${i}`}>
                      {a.how} at {a.passage}: {a.text}
                      {a.support.length > 0 && <span className="muted"> (rests on {a.support.join(', ')})</span>}
                    </li>
                  ))}
                  {(k.outcome.splits ?? []).map((x, i) => (
                    <li key={`s${i}`}>
                      Split <code>{x.entry}</code> at {x.passage}: out “{x.part}”, still kept “{x.rest}”
                    </li>
                  ))}
                  {(k.outcome.changes ?? []).map((x, i) => (
                    <li key={`c${i}`}>
                      Revised <code>{x.entry}</code> ({x.how}) at {x.passage}: {x.text}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {(k.outcome.history ?? []).length > 0 && (
              <section>
                <h3>Shared history kept</h3>
                <ul>
                  {k.outcome.history!.map((h, i) => (
                    <li key={i}>
                      {name(h.by)} at {h.passage}, with {h.participants.map(name).join(', ') || 'no one else'}: {h.event}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {(k.refused.length > 0 || (k.outcome.deferred ?? []).length > 0 || k.outcome.problems.length > 0) && (
              <section>
                <h3>Turned down</h3>
                <ul>
                  {k.refused.map((r, i) => (
                    <li key={`r${i}`} className="warn">
                      Refused: {r}
                    </li>
                  ))}
                  {(k.outcome.deferred ?? []).map((d, i) => (
                    <li key={`d${i}`}>Held back (a relevant entry was never compared): {d}</li>
                  ))}
                  {k.outcome.problems.map((p, i) => (
                    <li key={`p${i}`} className="muted">
                      Reply problem: {p}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {k.candidates && (
              <section>
                <h3>Put to the audit</h3>
                <p>
                  {k.candidates.shown.length} entries
                  {k.candidates.over > 0 && <span className="warn"> ({k.candidates.over} more left out by the cap)</span>}
                  {(k.missing ?? []).length > 0 && `; the first reply's new entries skipped ${k.missing!.join(', ')}`}
                </p>
                <p className="muted">{k.candidates.shown.join(', ')}</p>
              </section>
            )}
            {k.pool && (
              <section>
                <h3>The pool</h3>
                <p>
                  {k.pool.learned} account{k.pool.learned === 1 ? '' : 's'} made or changed ·{' '}
                  {k.pool.added.length > 0
                    ? `added ${k.pool.added.map((e) => `${e.id}@${e.version} (${e.kind})`).join(', ')}`
                    : 'nothing added'}
                  {k.pool.expired.length > 0 && ` · expired ${k.pool.expired.join(', ')}`}
                </p>
                <p className="muted">
                  After the close: {k.pool.size.entries} entries in force, {k.pool.size.accounts} accounts; changed versions in the save:{' '}
                  {k.pool.size.changes}.
                </p>
              </section>
            )}
          </>
        )
    },
    {
      id: 'calls',
      label: 'Calls',
      count: (ties?.calls.length ?? 0) + (end?.calls.length ?? 0),
      warn: failed > 0,
      render: () => (
        <section>
          <h3>
            Calls <small>(click a call for its prompt and reply)</small>
          </h3>
          <CallList
            calls={[...(ties?.calls ?? []), ...(end?.calls ?? [])]}
            about={about}
            {...(details.session && { session: details.session })}
          />
        </section>
      )
    }
  ]
  return tabs
}
