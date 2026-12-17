import { describe, expect, it } from 'vitest'
import type { Prompt } from '@engine/core'
import { KeepingSchema } from '@engine/characters'
import type { Entry } from '@engine/knowledge'
import { packWarnings, type Pack } from '@engine/pack'
import type { GameState } from '@engine/state'
import { fixture, yardScene } from '@tests/fixture'
import { scenePlan } from '@tests/scenePlan'
import { turnLore } from './lore'
import { runTurn, type TurnLlm } from './runTurn'
import { buildSceneDirectorPrompt } from './sceneDirector'
import { secretDisplay } from './secrets'

// Secrets on the director's sheet (lore injection.md §7.1, milestone 3.5 task 5).

/** A secret Tobin keeps for a test: a pool entry known to him alone, and his keeping record (§10.1). */
interface Extra {
  id: string
  text: string
  short?: string
  keywords?: string[]
}
/** The fixture with Tobin keeping extra secrets, and the per-character secret budget set. */
function pack(secrets: Extra[] = [], budget?: number): Pack {
  const entry = (s: Extra): Entry => ({
    id: `tobin-${s.id}`,
    version: 1,
    kind: 'fact',
    // An empty short form falls back to the text's first sentence.
    short: s.short ?? '',
    text: s.text,
    ties: { people: ['tobin'], places: [], groups: [], business: [] },
    keywords: s.keywords ?? [],
    audience: { common: false, people: ['tobin'], groups: [], present: [], regulars: [] },
    origin: 'authored'
  })
  return {
    ...fixture,
    ruleset: { ...fixture.ruleset, codex: { ...fixture.ruleset.codex, ...(budget !== undefined && { secretTokens: budget }) } },
    knowledge: [...fixture.knowledge!, ...secrets.map(entry)],
    characters: fixture.characters.map((c) =>
      c.id === 'tobin' ? { ...c, keeping: [...c.keeping, ...secrets.map((s) => ({ id: s.id, entry: `tobin-${s.id}`, tell: 'Hums' }))] } : c
    )
  }
}
const shown = (content: Pack, state: GameState, input: string) => turnLore(content, state, input).secrets
const form = (list: ReturnType<typeof shown>, id: string) => list.find((s) => s.id === id)
/** A scene where these secrets were validly kept, one turn each, oldest first. */
function keptBefore(state: GameState, ...turns: string[][]): GameState {
  const scene = state.scene!
  return {
    ...state,
    scene: {
      ...scene,
      turns: turns.map((kept, i) => ({ id: `t${i + 1}`, player: '...', beats: [], checks: [], speakers: [], texture: [], kept }))
    }
  }
}
const LONG = 'He owes a fence on the far side of the river for a cart of tallow, and the fence has started asking after his sister by name.'

describe('secret cues and full text on the sheet', () => {
  it('shows every held secret, as a cue or in full, with its id', () => {
    const list = shown(fixture, yardScene(), 'Ask the Guild.')
    expect(list.map((s) => s.id).sort()).toEqual(['mara.two-books', 'tobin.after-closing'])
    const prompt = buildSceneDirectorPrompt(fixture, yardScene(), 'Nice evening.', turnLore(fixture, yardScene(), 'Nice evening.')).system
    expect(prompt).toContain('Secret [mara.two-books]')
    expect(prompt).toContain('Secret [tobin.after-closing]')
  })

  it('writes a cue from the keeper’s part and the entry’s short form, or the short form or first sentence alone', () => {
    const content = pack([
      { id: 'debt', text: LONG, short: 'He owes a fence across the river' },
      { id: 'name', text: 'He was born Tobias Hale. Nobody here knows it.' }
    ])
    const state = yardScene()
    const system = buildSceneDirectorPrompt(content, state, 'Nice evening.', turnLore(content, state, 'Nice evening.')).system
    expect(system).toContain(
      "Secret [mara.two-books] (in short): Mara's part: she keeps the second ledger. The Guild keeps a second set of books."
    )
    expect(system).toContain('Secret [tobin.debt] (in short): He owes a fence across the river.')
    expect(system).toContain('Secret [tobin.name] (in short): He was born Tobias Hale.')
    // A cue leaves the tell and the reveal condition for the full form.
    expect(system).not.toMatch(/\[tobin\.debt\][^\n]*Tell:/)
  })

  it('expands a secret once the conversation brings up a group it is tied to, not because the group is background here', () => {
    // Mara is a Guild member, so the Guild's own entry is in the scene layer in full from the start.
    expect(turnLore(fixture, yardScene(), 'Nice evening.').layers.scene.entries.map((e) => e.id)).toContain('faction.guild')
    const quiet = form(shown(fixture, yardScene(), 'Nice evening.'), 'mara.two-books')
    expect(quiet).toMatchObject({ form: 'cue' })
    expect(quiet?.priority).toBeUndefined()
    // Named in the conversation, it counts, though the triggered layer leaves the Guild out as already carried.
    expect(form(shown(fixture, yardScene(), 'What does the Guild want with me?'), 'mara.two-books')).toMatchObject({
      form: 'full',
      priority: 'context'
    })
    expect(
      secretDisplay(fixture, yardScene(), { texts: ['Nice evening.'], mentioned: new Set(['faction.guild']) }).find(
        (s) => s.id === 'mara.two-books'
      )?.priority
    ).toBe('context')
  })

  it('expands a secret once the conversation names something canon in it', () => {
    const content = pack([
      { id: 'watch', text: 'He sold the Ward Watch a list of names, and they paid in pennies.', short: 'Sold the Watch some names' }
    ])
    expect(form(shown(content, yardScene(), 'Nice evening.'), 'tobin.watch')?.form).toBe('cue')
    expect(form(shown(content, yardScene(), 'Is the watch about tonight?'), 'tobin.watch')).toMatchObject({
      form: 'full',
      priority: 'context'
    })
  })

  it('expands a secret whose entry’s keywords were just said', () => {
    const content = pack([{ id: 'debt', text: LONG, keywords: ['fence', 'tallow'] }])
    expect(form(shown(content, yardScene(), 'Who buys tallow round here?'), 'tobin.debt')).toMatchObject({
      form: 'full',
      priority: 'keyword'
    })
    expect(form(shown(content, yardScene(), 'Nice evening.'), 'tobin.debt')).toMatchObject({ form: 'cue' })
  })

  it('puts a secret kept last turn first, then keyword hits, then context, within one budget', () => {
    // Room for exactly one of the two long secrets.
    const content = pack(
      [
        { id: 'debt', text: LONG, short: 'Owes a fence', keywords: ['fence'] },
        { id: 'river', text: LONG.replace('tallow', 'lamp oil'), short: 'Owes a fence too', keywords: ['fence'] }
      ],
      35
    )
    const list = shown(content, keptBefore(yardScene(), ['tobin.river']), 'Ask the fence.')
    expect(form(list, 'tobin.river')).toMatchObject({ form: 'full', priority: 'kept' })
    expect(form(list, 'tobin.debt')).toMatchObject({ form: 'cue', priority: 'keyword' })
  })

  it('breaks ties by the most recently kept secret in the scene, then by id', () => {
    const content = pack(
      [
        { id: 'debt', text: LONG, short: 'Owes a fence', keywords: ['fence'] },
        { id: 'river', text: LONG.replace('tallow', 'lamp oil'), short: 'Owes a fence too', keywords: ['fence'] }
      ],
      35
    )
    // Neither was kept last turn, so both rank as keyword hits; river was kept more recently.
    const recent = shown(content, keptBefore(yardScene(), ['tobin.debt'], ['tobin.river'], []), 'Ask the fence.')
    expect(form(recent, 'tobin.river')?.form).toBe('full')
    expect(form(recent, 'tobin.debt')?.form).toBe('cue')
    // Never kept: the id decides.
    const fresh = shown(content, yardScene(), 'Ask the fence.')
    expect(form(fresh, 'tobin.debt')?.form).toBe('full')
    expect(form(fresh, 'tobin.river')?.form).toBe('cue')
  })

  it('gives each character one budget for all their secrets, charging only the extra text, and keeps every cue once it is spent', () => {
    const content = pack([{ id: 'debt', text: LONG, short: 'Owes a fence', keywords: ['fence'] }], 1000)
    const list = shown(content, yardScene(), 'Ask the fence.')
    // Nothing touched Mara's, so it stays a cue whatever the budget.
    expect(form(list, 'mara.two-books')).toMatchObject({ form: 'cue', expansionTokens: 0 })
    const debt = form(list, 'tobin.debt')!
    expect(debt.form).toBe('full')
    expect(debt.expansionTokens).toBeGreaterThan(0)
    const spent = shown(pack([{ id: 'debt', text: LONG, short: 'Owes a fence', keywords: ['fence'] }], 0), yardScene(), 'Ask the fence.')
    expect(spent.map((s) => s.form)).toEqual(['cue', 'cue', 'cue'])
    // A secret whose cue is as long as its full text costs nothing extra, so it shows in full even then.
    expect(
      form(shown(pack([{ id: 'short', text: 'He hums.', keywords: ['hum'] }], 0), yardScene(), 'Why do you hum?'), 'tobin.short')?.form
    ).toBe('full')
  })
})

describe('keeping a secret shown as a cue', () => {
  const llm = (director: string, reply: string): TurnLlm => ({
    direct: async () => director,
    write: async (_p: Prompt, onDelta) => {
      onDelta(reply)
      return reply
    }
  })
  const content = pack([{ id: 'debt', text: LONG, short: 'He owes a fence across the river', keywords: ['tallow'] }], 0)
  const plan = {
    player_action: { doing: 'asks about the tallow across the river', uncertain: false },
    focus: ['tobin'],
    moments: [{ who: 'tobin', lands: 'a question too close to home', wants: 'to change the subject' }],
    pressures: [{ who: 'tobin', kind: 'secret', secret: 'tobin.debt', touched: 'tallow', approach: 'deflect' }],
    stakes: 'whether the debt comes up'
  }
  const input = 'Anyone you sold tallow to across the river?'

  it('passes the relevance check from the cue and gives the writer the whole secret', () => {
    expect(form(shown(content, yardScene(), input), 'tobin.debt')?.form).toBe('cue')
    const { plan: checked } = scenePlan(content, yardScene(), input, plan)
    const tobin = checked.speakers.find((s) => s.id === 'tobin')!
    expect(tobin.kept).toEqual(['tobin.debt'])
    expect(tobin.hiding).toContain('the fence has started asking after his sister')
  })

  it('records the keep, so the secret is first in line next turn', async () => {
    const { state, trace } = await runTurn(
      pack([{ id: 'debt', text: LONG, short: 'He owes a fence across the river', keywords: ['tallow'] }]),
      yardScene(),
      input,
      llm(JSON.stringify(plan), 'Tobin: "Not a soul."')
    )
    expect(state.scene!.turns.at(-1)!.kept).toEqual(['tobin.debt'])
    expect(trace.lore?.secrets?.map((s) => s.id)).toContain('tobin.debt')
    expect(form(shown(pack([{ id: 'debt', text: LONG }]), state, 'Nice evening.'), 'tobin.debt')).toMatchObject({
      form: 'full',
      priority: 'kept'
    })
  })
})

describe('secret authoring', () => {
  it('keeps a secret’s content in its pool entry: a keeping record says only how it is kept', () => {
    expect(KeepingSchema.safeParse({ entry: 'x', tell: 't', role: 'r', angle: 'a' }).success).toBe(true)
    // The content (text, short form, keywords) and a codex pointer belong to no record.
    expect(KeepingSchema.safeParse({ entry: 'x', tell: 't', text: 'A thing.' }).success).toBe(false)
    expect(KeepingSchema.safeParse({ entry: 'x', tell: 't', codex: 'faction.guild.second-ledger' }).success).toBe(false)
    // A part goes with how they feel about it.
    expect(KeepingSchema.safeParse({ entry: 'x', tell: 't', role: 'r' }).success).toBe(false)
  })

  it('warns when an authored character starts with more secrets than the ruleset allows', () => {
    expect(packWarnings(fixture)).toEqual([])
    const crowded = pack([
      { id: 'a', text: 'A.' },
      { id: 'b', text: 'B.' },
      { id: 'c', text: 'C.' }
    ])
    expect(packWarnings(crowded)).toEqual(["tobin starts with 4 secrets; more than 3 crowds the director's sheet"])
  })
})
