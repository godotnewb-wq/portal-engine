# Prompt growth over a 25-turn scene (Milestone 6.5 task 9)

Scripted turns at the Sump Lantern, no model call. Tokens are characters ÷ 4. System prompts are measured as totals; user messages by section.

Director system: 7460, 7640, 7767, 7699, 7703, 7781. Writer system: 4636, 4531, 4429, 4429, 4419, 4404.

| director user | turn 1 | turn 5 | turn 10 | turn 15 | turn 20 | turn 25 |
|---|---:|---:|---:|---:|---:|---:|
| **total** | 1144 | 1828 | 2248 | 2267 | 2179 | 2794 |
| (top) | 0 | 0 | 0 | 0 | 0 | 0 |
| # Now | 8 | 8 | 8 | 8 | 8 | 8 |
| # The situation | 34 | 34 | 34 | 34 | 34 | 34 |
| # Why each person is here | 29 | 29 | 29 | 29 | 29 | 29 |
| # The scene opens now. | 1 |  |  |  |  |  |
| # Nothing has been said on screen yet. | 1 |  |  |  |  |  |
| # Turns since each last spoke | 11 | 11 | 11 | 11 | 11 | 11 |
| # Help with the player's checks | 16 | 16 | 16 | 16 | 16 | 16 |
| # How things stand here, for resolving actions only | 273 | 295 | 474 | 446 | 295 | 474 |
| # Rumors tied to this | 18 | 18 | 18 | 18 | 18 | 18 |
| # Official stances between the factions here | 14 | 14 | 14 | 14 | 14 | 14 |
| # What could press on each person this turn | 70 | 70 | 70 | 70 | 70 | 70 |
| # Facts they could draw on | 241 | 569 | 479 | 514 | 467 | 676 |
| # Places the player could go | 174 | 174 | 174 | 174 | 174 | 174 |
| # The player says or does | 9 | 12 | 15 | 13 | 13 | 11 |
| # Earlier in the scene |  | 20 | 160 | 303 | 415 | 501 |
| # Last turns |  | 110 | 86 | 75 | 72 | 68 |
| # Already said on screen |  | 35 | 35 | 100 | 159 | 159 |
| # Terms on the table this scene |  | 34 | 104 | 104 | 104 | 104 |
| # Lore that has come up |  | 85 | 228 | 44 |  | 134 |

| writer user | turn 1 | turn 5 | turn 10 | turn 15 | turn 20 | turn 25 |
|---|---:|---:|---:|---:|---:|---:|
| **total** | 671 | 960 | 1200 | 1381 | 1483 | 1525 |
| (top) | 0 | 0 | 0 | 0 | 0 | 0 |
| # Where you are | 45 | 45 | 45 | 45 | 45 | 45 |
| # Now | 8 | 8 | 8 | 8 | 8 | 8 |
| # The situation | 34 | 34 | 34 | 34 | 34 | 34 |
| # Why each person is here | 26 | 26 | 26 | 26 | 26 | 26 |
| # The place's details | 147 | 147 | 147 | 147 | 147 | 147 |
| # What the player has been told this scene | 10 | 55 | 55 | 102 | 148 | 148 |
| # What each person brings to this exchange | 21 | 35 | 36 | 36 | 35 | 36 |
| # Also here | 36 | 41 | 44 | 44 | 44 | 43 |
| # How people here stand with each other | 90 | 108 | 37 | 37 | 108 | 72 |
| # The player says or does | 49 | 54 | 60 | 57 | 57 | 52 |
| # Terms on the table this scene |  | 34 | 104 | 104 | 104 | 104 |
| # Earlier in the scene |  | 20 | 160 | 303 | 415 | 501 |
| # Last turns |  | 99 | 75 | 63 | 60 | 56 |
| # What they know, if it comes up |  |  | 85 | 91 |  |  |

## What the writer still has at turn 25

# Terms on the table this scene (keep to them: nothing is agreed until someone accepts on screen)
- [term.1] Oria's offer to Rook: forty cinders a head, half when the case is in your hands, half when it is in mine. Countered by Rook on the points the counteroffer changes; the rest stands.
- [term.2] Rook's counteroffer to Oria: Make it sixty, half up front. Countered by Oria on the points the counteroffer changes; the rest stands.
- [term.3] Oria's counteroffer to Rook: Fifty, half now. Accepted by Rook.


# What the player has been told this scene
- A Courier on a run owes no tithe on the lower stairs. Off-duty status alone grants no exemption.
- The Sump Lantern’s back door opens onto an unpatrolled maintenance stair.
- The lower-stairs pump seals are overdue for service. Three are bleeding Aether.
- Brask knows how to operate the station valves in order.
- Oria’s assignment is to retrieve a sealed case from Pump Station Nine’s lower level before a rival crew does.
- A rival crew has been asking about Pump Station Nine.
- The lower level at Pump Station Nine fills with the tide around midnight. Its upper route is separate.


# Earlier in the scene
Rook: Evening, all.
Vex: "You made it. Sit before someone takes the stool."

Rook: Oria, what is the job?
Oria: "A sealed case in Pump Station Nine's flooded lower level, before a rival crew gets it."

Rook: What does it pay?
Oria: "Forty cinders a head, half when the case is in your hands, half when it is in mine."

Rook: Brask, when does the lower level flood?
Brask: "I service the skim pump up in the gallery. The lower level floods with the tide around midnight."

Rook: Vex, what do you think?
Vex: "I think it's a wet night for forty."

Rook: Oria, say the price again.
Oria: "Forty a head.

[…]

front.
Oria: "Sixty is a number I would have to send a boy for."

Rook: Kesh, you ride the Coil Line. Seen any crews?
Kesh: "Two Saints got off at the Foundry Stop an hour ago. That is all I saw."

Rook: Oria, meet me somewhere.
Oria: "Fifty, half now. That I can do."

Rook: Brask, can the valves buy us time?
Brask: "If someone turns the big wheel-valves in the right order and the seals hold, about twenty minutes. I know the order."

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
- [knowledge.stairs-control.1] The Drowned Saints control the lower stairs and the flooded pump stations beneath them. The Ward Office has nominal authority.
- [knowledge.tithe.1] The Drowned Saints collect the tithe from people using the lower stairs at the landing halfway down.
- [knowledge.skim.1] The Drowned Saints skim raw Aether from the water at Pump Station Nine.
- [knowledge.vex-slate.1] Vex carries a small standing debt at the Sump Lantern.
- [knowledge.gin.1] Vex says the bartender waters the cheap gin.
- [knowledge.vex-runs.1] Vex made two sealed runs for Oria. Both paid on time. One went wrong.

Brask [brask]:
- [knowledge.stairs-control.1] The Drowned Saints control the lower stairs and the flooded pump stations beneath them. The Ward Office has nominal authority.
- [knowledge.tithe.1] The Drowned Saints collect the tithe from people using the lower stairs at the landing halfway down.
- [knowledge.skim.1] The Drowned Saints skim raw Aether from the water at Pump Station Nine.
- [knowledge.chiller.1] Brask fixed the Sump Lantern’s ice chiller last winter and drinks free there on Tuesdays.
- [knowledge.brask-pass.1] Ysolde does not charge Brask the tithe. Her arrangement with him does not bind every collector.
- [knowledge.service.1] Brask services the Saints’ skim pump in the upper gallery at Station Nine. Ysolde knows he understands the valves.

Oria Senn [oria-senn]:
- [knowledge.brask-friend.1] Oria knows Vex is Brask’s friend and that Brask services many Ninth Turn pumps.
- [knowledge.job-pay.1] The client offers triple the usual rate and has not told Oria why.
- [knowledge.network-trade.1] Oria’s network passes information to buyers.
- [knowledge.sealed-job.1] Oria’s assignment is to retrieve a sealed case from Pump Station Nine’s lower level before a rival crew does. (the player has heard this)
- [oria-senn.k1] Oria believes Vex dislikes her.
- [oria-senn.k2] Oria has heard good things about Brask’s work.

Kesh [kesh]:
- [knowledge.stairs-control.1] The Drowned Saints control the lower stairs and the flooded pump stations beneath them. The Ward Office has nominal authority.
- [knowledge.tithe.1] The Drowned Saints collect the tithe from people using the lower stairs at the landing halfway down.
- [knowledge.skim.1] The Drowned Saints skim raw Aether from the water at Pump Station Nine.
- [knowledge.checkpoint.1] Bulk checkpoints changed hands twice this year. Present control is uncertain.
- [lore.faction.low-turns-syndicates.drowned-saints] The Drowned Saints are the Ninth Turn’s syndicate.
- [lore.faction.low-turns-syndicates.drowned-saints.the-abbess] The title of the Drowned Saints’ boss, above the deacons and the saints.

