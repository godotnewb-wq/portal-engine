# engine/time

Game time and the calendar (time and travel §1–2). `state.time` counts minutes since midnight on the game's first day and is the only clock; `state.startDate`, the first day's date, anchors it. Everything that turns the clock into dates, weekdays, times of day, periods or words, or moves it, goes through here. The engine owns the calendar's structure, so every pack shares it: the Gregorian calendar, fixed day and month names, fixed hours all year.

- How long a turn takes is the director's word, in the ruleset's `clock.durations` (Milestone 6 task 2; `engine/scene`'s `turnTime`), not a constant here.
- `calendar.ts` (Milestone 6 task 1):
  - `MINUTES_PER_DAY`, `DAYS` (Monday first), `TimeOfDaySchema` (`HH:MM`), `CalendarDateSchema` (a real `YYYY-MM-DD`), `minutesOf`, `timeOfDay`.
  - `dayOf`: which day of the game a time falls on; the date changes at midnight. `dateOf`, `weekdayOf`, `dayName`.
  - `clockLabel`: the clock as the player sees it, "Tue 10 Mar, 21:40". `whenWords`: the time for prompts, "Tuesday, 21:40, late evening" (task 2).
  - `PERIODS`, `periodAt`: the named periods of the day (night, early morning, morning, afternoon, evening, late evening) and their hours (*tune*), for prompts and texture by period; never shown to the player.
  - Windows of time on given days, as haunts have them: `Window`, `daysOf`, `inWindow` (a window that crosses midnight runs on into the next day; its end minute is outside it), `windowsOverlap`.
  - Calendar events: `CalendarEventSchema` (a name and a line in words, on a fixed `date`, `MM-DD` every year or `YYYY-MM-DD` once, or on a `weekday`, every one or the `nth` of the month, in one `month` if given), `falls`, `eventsOn`.
- `clock.ts`: `daysSince`, `agoWords` (how old something is in midnights crossed, and in words for prompts: "4 days ago"); `nextMorning` (the first morning after a time, at the ruleset's `clock.morning`: where Sleep moves the clock; Next day is an internal/helper name, no longer the app button).

**Depends on:** rules (types only).
**Design:** time and travel §2 (the calendar), §7 (haunts); Milestone 6 plan, task 1.
