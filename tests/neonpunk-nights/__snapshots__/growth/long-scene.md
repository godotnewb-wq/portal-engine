# Prompt growth over a 25-turn scene (Milestone 6.5 task 9)

Scripted turns at the Sump Lantern, no model call. Tokens are characters ÷ 4. System prompts are measured as totals; user messages by section.

Director system: 7182, 7273, 7483, 7424, 7429, 7483. Writer system: 4539, 4434, 4332, 4332, 4322, 4307.

| director user | turn 1 | turn 5 | turn 10 | turn 15 | turn 20 | turn 25 |
|---|---:|---:|---:|---:|---:|---:|
| **total** | 558 | 1132 | 1412 | 1433 | 1480 | 1937 |
| (top) | 0 | 0 | 0 | 0 | 0 | 0 |
| # Now | 8 | 8 | 8 | 8 | 8 | 8 |
| # The situation | 34 | 34 | 34 | 34 | 34 | 34 |
| # Why each person is here | 29 | 29 | 29 | 29 | 29 | 29 |
| # The scene opens now. | 1 |  |  |  |  |  |
| # Nothing has been said on screen yet. | 1 |  |  |  |  |  |
| # Turns since each last spoke | 11 | 11 | 11 | 11 | 11 | 11 |
| # Help with the player's checks | 16 | 16 | 16 | 16 | 16 | 16 |
| # Official stances between the factions here | 14 | 14 | 14 | 14 | 14 | 14 |
| # What could press on each person this turn | 70 | 70 | 70 | 70 | 70 | 70 |
| # Facts they could draw on | 44 | 169 | 95 | 182 | 158 | 323 |
| # Places the player could go | 191 | 191 | 191 | 191 | 191 | 191 |
| # The player says or does | 9 | 12 | 15 | 13 | 13 | 11 |
| # Earlier in the scene |  | 20 | 158 | 295 | 407 | 501 |
| # Last turns |  | 97 | 75 | 63 | 60 | 56 |
| # Already said on screen |  | 71 | 71 | 152 | 205 | 205 |
| # Terms on the table this scene |  | 26 | 101 | 101 | 101 | 101 |
| # Lore that has come up |  | 187 | 346 | 76 |  | 190 |

| writer user | turn 1 | turn 5 | turn 10 | turn 15 | turn 20 | turn 25 |
|---|---:|---:|---:|---:|---:|---:|
| **total** | 658 | 928 | 1123 | 1317 | 1478 | 1527 |
| (top) | 0 | 0 | 0 | 0 | 0 | 0 |
| # Where you are | 80 | 80 | 80 | 80 | 80 | 80 |
| # Now | 8 | 8 | 8 | 8 | 8 | 8 |
| # The situation | 34 | 34 | 34 | 34 | 34 | 34 |
| # Why each person is here | 26 | 26 | 26 | 26 | 26 | 26 |
| # The place's details | 147 | 147 | 147 | 147 | 147 | 147 |
| # What the player has been told this scene | 10 | 65 | 65 | 136 | 185 | 185 |
| # What each person brings to this exchange | 21 | 35 | 36 | 36 | 35 | 36 |
| # Also here | 36 | 41 | 44 | 44 | 44 | 43 |
| # How people here stand with each other | 42 | 42 | 37 | 37 | 42 | 6 |
| # The player says or does | 49 | 54 | 60 | 57 | 57 | 52 |
| # Terms on the table this scene |  | 26 | 101 | 101 | 101 | 101 |
| # Earlier in the scene |  | 20 | 158 | 295 | 407 | 501 |
| # Last turns |  | 97 | 75 | 63 | 60 | 56 |

## What the writer still has at turn 25

# Terms on the table this scene (keep to them: nothing is agreed until someone accepts on screen)
- [term.1] Oria's offer: forty cinders a head, half on the case, half on delivery. Countered by Rook on the points the counteroffer changes; the rest stands.
- [term.2] Rook's counteroffer to Oria: sixty cinders a head, half up front. Countered by Oria on the points the counteroffer changes; the rest stands.
- [term.3] Oria's counteroffer to Rook: fifty cinders a head, half now. Accepted by Rook.


# What the player has been told this scene
- The Sump Lantern's back door opens onto a maintenance stair nobody patrols
- The Drowned Saints take their tithe at the landing halfway down the lower stairs; Couriers on a run pass free
- He has serviced the Drowned Saints' skim pump in Pump Station Nine's upper gallery for two years; the lower level floods with the tide around midnight
- The big wheel-valves can drain the lower level for about twenty minutes, if someone turns them in the right order and the seals hold; he knows the order
- The seals on the lower stairs' pumps are overdue, and three are bleeding Aether
- The job: retrieve a sealed case from Pump Station Nine's flooded lower level before a rival crew does
- A rival crew has been asking about the same station


# Earlier in the scene
Rook: Evening, all.
Vex: "You made it. Sit before someone takes the stool."

Rook: Oria, what is the job?
Oria: "A sealed case in Pump Station Nine's flooded lower level, before a rival crew gets it."

Rook: What does it pay?
Oria: "Forty cinders a head, half when the case is in your hands, half when it is in mine."

Rook: Brask, have you been down there?
Brask: "I service the skim pump up in the gallery. The lower level floods with the tide around midnight."

Rook: Vex, what do you think?
Vex: "I think it's a wet night for forty."

Rook: Oria, say the price again.
Oria: "Forty a head. Half on

[…]

Make it sixty, half up front.
Oria: "Sixty is a number I would have to send a boy for."

Rook: Kesh, you ride the Coil Line. Seen any crews?
Kesh: "Two Saints got off at the Foundry Stop an hour ago. That is all I saw."

Rook: Oria, meet me somewhere.
Oria: "Fifty, half now. That I can do."

Rook: Brask, can the valves buy us time?
Brask: "If someone turns the big wheel-valves in the right order, twenty minutes. I know the order."

Rook: Vex, the back door. Where does it go?
Vex: "A maintenance stair nobody patrols. I have used it."

Rook: Fifty, half now. Deal, Oria.
Oria: "Done."

Rook: Kesh, when does the last car run?
Kesh: "Car 14 makes its last loop at half past one."

Rook: Oria, who else is looking for the case?
Oria: "A rival crew has been asking about the same station."

Rook: Brask, what about the seals?
Brask: "Three are bleeding Aether. Overdue."

Rook: Vex, can you get us past the Saints?
Vex: "Couriers on a run pass free at the landing. You two are my run."

Rook: Oria, the half now. Put it on the table.
Oria: "Twenty-five a head, counted. There."

Rook: Kesh, will you come with us?
Kesh: "No. I have a car to run."

Rook: Brask, are you in?
Brask: "I am in. Somebody has to turn the valves."

Rook: Vex, last chance to back out.
Vex: "And miss you drowning? No."

Rook: Oria, anything else we should know?
Oria: "Only that the client is patient and I am not."


## What the director has to draw on at turn 25

# Facts they could draw on (ids for draws_on)
Vex [vex]:
- [lore.faction.low-turns-syndicates.drowned-saints] The Ninth Turn’s syndicate, who hold the lower stairs and take a tithe.
- [lore.faction.low-turns-syndicates.drowned-saints.the-abbess] The title of the Drowned Saints’ boss, above the deacons and the saints.

Brask [brask]:
- [lore.faction.low-turns-syndicates.drowned-saints] The Ninth Turn’s syndicate, who hold the lower stairs and take a tithe.
- [lore.faction.low-turns-syndicates.drowned-saints.the-abbess] The title of the Drowned Saints’ boss, above the deacons and the saints.

Oria Senn [oria-senn]:
- [lore.faction.low-turns-syndicates.drowned-saints] The Ninth Turn’s syndicate, who hold the lower stairs and take a tithe.
- [lore.faction.low-turns-syndicates.drowned-saints.the-abbess] The title of the Drowned Saints’ boss, above the deacons and the saints.

Kesh [kesh]:
- [lore.faction.low-turns-syndicates.drowned-saints] The Ninth Turn’s syndicate, who hold the lower stairs and take a tithe.
- [lore.faction.low-turns-syndicates.drowned-saints.the-abbess] The title of the Drowned Saints’ boss, above the deacons and the saints.

Anyone here (the place's news):
- [place.1] Grid Corporation surveyors were seen on the lower stairs this week
- [place.2] Someone chalked an Animist spiral on the back door

