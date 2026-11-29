# engine/time

Game time: the clock as days, times and durations. `state.time` counts minutes since the game's start and is the only
clock. Everything that turns it into days or words, or moves it, goes through here.

- `MINUTES_PER_DAY`; `MINUTES_PER_TURN`, the minutes a turn of talk takes (*tune*).
- `dayOf`: which day a time falls on, counted from the ruleset's `clock.morning` rollover, where the daily upkeep runs.
- `daysSince`, `agoWords`: how old something is in midnights crossed, and in words for prompts ("4 days ago").
- `nextMorning`: the first morning after a time, where Next day moves the clock.

**Depends on:** rules (types only).
**Design:** time and travel §2 (the calendar, Milestone 6 task 1).
