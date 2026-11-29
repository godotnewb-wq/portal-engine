import type { Pack } from '@engine/pack'
import { OVERUSED_PHRASES, SCENE_LENGTH } from './style'
import { sceneDirectorRules } from './sceneDirector'
import { SCENE_FORMAT, SCENE_STYLE } from './sceneWriter'
import { OPENING_STYLE } from './opening'

/**
 * The fixed text the turn prompts are built from: the director's rules, the writer's style and format, the opening's
 * style, the phrase lists, the length guide and the pack's tone. The logs record a hash of it as the prompt version,
 * so two runs can be told apart when any of it changed. Per-turn material (the scene, the plan) is not part of it.
 * The same text as the `scene` pipeline hashed before `situation` was removed (Milestone 5 task 9), so the version
 * carries on unchanged.
 */
export function promptSources(content: Pack): string[] {
  return [
    sceneDirectorRules(content.ruleset),
    SCENE_STYLE,
    SCENE_FORMAT,
    OPENING_STYLE,
    JSON.stringify(SCENE_LENGTH),
    OVERUSED_PHRASES.join('\n'),
    content.phrases.join('\n'),
    content.tone
  ]
}
