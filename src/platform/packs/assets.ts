import { existsSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'

/** The picture types a pack may carry, by extension. */
export const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
}

/**
 * A pack's picture on disk, for the `pack-asset://` route (Milestone 5 code audit S6; Milestone 6 task 8): its path and
 * type, or undefined when the path leaves the pack folder, isn't a picture, or isn't there. A pack can't point the app
 * at any other file.
 */
export function packAsset(dir: string, relative: string): { path: string; type: string } | undefined {
  const root = resolve(dir)
  const path = resolve(root, relative)
  const type = IMAGE_TYPES[extname(path).toLowerCase()]
  if (!type || !path.startsWith(root + sep) || !existsSync(path) || !statSync(path).isFile()) return undefined
  return { path, type }
}

/** The renderer's URL for a pack's picture: `pack-asset://<pack id>/<path in the pack>`. */
export const packAssetUrl = (packId: string, relative: string): string =>
  `pack-asset://${packId}/${relative.split('/').map(encodeURIComponent).join('/')}`
