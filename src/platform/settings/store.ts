import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { LLM_PROFILE_IDS, SettingsSchema, type Settings, type SettingsUpdate } from '@llm'
import { cleanLoreBudgets, type LoreBudgetOverrides } from '@engine/rules'

/** Keeps API keys encrypted on disk; the app backs it with Electron's `safeStorage`. */
export interface KeyCipher {
  /** The key as kept on disk. */
  encrypt: (key: string) => string
  /** The key again, or a throw if it was sealed elsewhere. */
  decrypt: (sealed: string) => string
}

/** What the settings file holds besides the profiles. */
interface Extras {
  /** More folders to look for packs in (architecture §9), for authors working outside the app-data folder. */
  packFolders: string[]
  /** Whether play is logged (milestone 2, A2); on until the game is public, so playtests always leave a record. */
  logging: boolean
  /** The player's lore budgets over every pack's own (milestone 3, task 10); a field left out uses the pack's. */
  loreBudgets: LoreBudgetOverrides
}

const NO_EXTRAS: Extras = { packFolders: [], logging: true, loreBudgets: {} }

/**
 * The settings file, JSON. Each profile sits under its id with its key encrypted when a cipher is given
 * (`apiKeyEncrypted` says which), beside the pack folders, the logging switch and the lore budgets. A file that is
 * missing or can't be read starts from the defaults; a key encrypted elsewhere (another machine or account) reads as
 * none and has to be typed again; a lore budget out of bounds is brought back in.
 */
export class SettingsStore {
  private settings: Settings
  private extras: Extras

  constructor(
    private readonly path: string,
    /** Without one, keys are kept in plain text. */
    private readonly cipher?: KeyCipher
  ) {
    const read = this.read()
    this.settings = read.settings
    this.extras = read.extras
  }

  get(): Settings {
    return this.settings
  }

  /** Takes the settings screen's profiles; a key it leaves out stays as saved, an empty one is cleared. */
  update(changes: SettingsUpdate): Settings {
    const next = Object.fromEntries(
      LLM_PROFILE_IDS.map((id) => [id, { ...changes[id], apiKey: changes[id].apiKey ?? this.settings[id].apiKey }])
    )
    this.settings = SettingsSchema.parse(next) // checked again, as if read
    this.write()
    return this.settings
  }

  getPackFolders(): string[] {
    return this.extras.packFolders
  }

  /** Keeps the folders given, trimmed, without blanks or repeats. */
  setPackFolders(folders: string[]): string[] {
    return this.change('packFolders', [...new Set(folders.map((f) => f.trim()))].filter(Boolean))
  }

  getLogging(): boolean {
    return this.extras.logging
  }

  setLogging(on: boolean): boolean {
    return this.change('logging', on)
  }

  getLoreBudgets(): LoreBudgetOverrides {
    return this.extras.loreBudgets
  }

  /** Keeps the budgets given, cleaned: numbers only, rounded, within bounds. Returns what was kept. */
  setLoreBudgets(raw: unknown): LoreBudgetOverrides {
    return this.change('loreBudgets', cleanLoreBudgets(raw).overrides)
  }

  private change<K extends keyof Extras>(key: K, value: Extras[K]): Extras[K] {
    this.extras = { ...this.extras, [key]: value }
    this.write()
    return value
  }

  private read(): { settings: Settings; extras: Extras } {
    let file: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.path, 'utf8'))
      if (!parsed || typeof parsed !== 'object') throw new Error('not an object')
      file = parsed as Record<string, unknown>
    } catch {
      return { settings: SettingsSchema.parse({}), extras: NO_EXTRAS }
    }
    const folders = Array.isArray(file['packFolders']) ? file['packFolders'].filter((f): f is string => typeof f === 'string') : []
    const extras: Extras = {
      packFolders: folders,
      logging: typeof file['logging'] === 'boolean' ? file['logging'] : NO_EXTRAS.logging,
      loreBudgets: cleanLoreBudgets(file['loreBudgets']).overrides
    }
    const profiles: Record<string, unknown> = {}
    for (const id of LLM_PROFILE_IDS.values()) {
      const stored = file[id]
      if (!stored || typeof stored !== 'object') continue
      const { apiKeyEncrypted, apiKey, ...rest } = stored as Record<string, unknown>
      const key = typeof apiKey === 'string' ? apiKey : ''
      profiles[id] = { ...rest, apiKey: apiKeyEncrypted === true ? this.openKey(key) : key }
    }
    const settings = SettingsSchema.safeParse(profiles)
    return { settings: settings.success ? settings.data : SettingsSchema.parse({}), extras }
  }

  private openKey(stored: string): string {
    if (!this.cipher) return ''
    try {
      return this.cipher.decrypt(stored)
    } catch {
      return ''
    }
  }

  private write(): void {
    const file: Record<string, unknown> = { ...this.extras }
    for (const [id, profile] of LLM_PROFILE_IDS.map((x) => [x, this.settings[x]] as const)) {
      const { apiKey, ...rest } = profile
      const sealed = !!this.cipher && apiKey !== ''
      file[id] = { ...rest, apiKey: sealed ? this.cipher!.encrypt(apiKey) : apiKey, apiKeyEncrypted: sealed }
    }
    mkdirSync(dirname(this.path), { recursive: true }) // the app-data folder, on first run
    // Written beside the file and moved into place, so a crash midway can't leave the settings half written.
    writeFileSync(`${this.path}.tmp`, JSON.stringify(file, null, 2))
    renameSync(`${this.path}.tmp`, this.path)
  }
}
