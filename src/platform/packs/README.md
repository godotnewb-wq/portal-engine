# platform/packs

**Milestone 6.6 Task 2.** The loader reads the optional `facts/` directory in filename order. Each JSON file supplies an array of entries. The [pack builder](../../engine/pack/README.md) checks their forms and cross-file references.

Finds and reads packs on disk.

- `discoverPacks(sources)`: scans the bundled packs, the user packs folder in app data and any extra folders from Settings. Every pack is listed, including broken ones with their problems and packs sharing an id (marked), and covers are read as data URLs.
- `readPack(dir)` / `readPackFiles(dir)` / `loadPack(dir)`: read one pack folder (including every `.md` file under `codex/`) and pass its files to `engine/pack`'s `buildPack`.

**Depends on:** engine/pack. **Design:** `architecture.md` §9.

**Pack pictures** (`assets.ts`, Milestone 5 code audit S6, Milestone 6 task 8): `packAsset(dir, path)` is a picture inside a pack folder (png, jpg, webp), or nothing for a path that leaves the folder, another kind of file or a missing one; main's `pack-asset://` route and the picker's cover both go through it. `packAssetUrl` builds the URL form the renderer uses (the renderer imports platform code only as types, so the place view writes the same form itself).
