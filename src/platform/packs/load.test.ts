import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadPack } from './load'

const FIXTURE = join(__dirname, '../../../packs/test-fixture')

/** Every file under a folder. */
const filesIn = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? filesIn(join(dir, name)) : [join(dir, name)]))

describe('reading a pack', () => {
  let copy = ''
  afterEach(() => copy && rmSync(copy, { recursive: true, force: true }))

  it('reads a pack checked out with Windows line ends as if it had Unix ones', () => {
    copy = mkdtempSync(join(tmpdir(), 'pack-crlf-'))
    cpSync(FIXTURE, copy, { recursive: true })
    for (const file of filesIn(copy)) writeFileSync(file, readFileSync(file, 'utf8').replace(/\n/g, '\r\n'))

    const crlf = loadPack(copy)
    const lf = loadPack(FIXTURE)
    expect(JSON.stringify(crlf)).not.toContain('\\r')
    expect(crlf).toEqual(lf)
  })
})
