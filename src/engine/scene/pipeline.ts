/**
 * The turn pipeline (Milestone 5). `scene` is the only one since Milestone 5 closed (task 9, 2026-11-28, user):
 * `situation`, the turn in code from Milestone 2, was removed after the closing comparison. `Pipeline` still names
 * both, since logs and bench runs record which one made their turns and older ones were made with `situation`.
 */
export type Pipeline = 'situation' | 'scene'

/** The pipeline every turn runs. */
export const PIPELINE = 'scene' satisfies Pipeline
