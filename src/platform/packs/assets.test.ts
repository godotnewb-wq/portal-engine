import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { packAsset, packAssetUrl } from './assets'

// The pack-asset route's guard (Milestone 5 code audit S6, Milestone 6 task 8): pictures inside the pack only.
const PACK = join(__dirname, '../../../packs/neonpunk-nights')

describe('pack assets', () => {
  it('serve a picture inside the pack, and nothing outside it or of another kind', () => {
    expect(packAsset(PACK, 'cover.png')).toEqual({ path: join(PACK, 'cover.png'), type: 'image/png' })
    expect(packAsset(PACK, '../neonpunk-nights/cover.png')?.type).toBe('image/png')
    expect(packAsset(PACK, '../../package.json')).toBeUndefined()
    expect(packAsset(PACK, 'pack.json')).toBeUndefined()
    expect(packAsset(PACK, 'missing.png')).toBeUndefined()
    expect(packAsset(PACK, '/etc/passwd.png')).toBeUndefined()
  })

  it('are addressed by pack id and path', () => {
    expect(packAssetUrl('ada-pack', 'places/the yard.png')).toBe('pack-asset://ada-pack/places/the%20yard.png')
  })
})
