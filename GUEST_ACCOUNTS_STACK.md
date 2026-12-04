# Guest accounts for Zone 00 — stacked by Doucet, Dec 4, 2026 (NOT built; stacks until his go)

His design, in his words' shape:

1. **Guests count.** Somebody who pops on and listens without claiming a name is a guest, and guests appear on THE LISTENERS board. The headline listener count includes guests, not just claimed names. (This is the fix for the "stuck on 69" read: the board was only counting claimed names with points.)
2. **Guests earn points.** A guest's plays score under the same system as everyone else (minutes + finishes + depth, 8h/day cap, same plausibility clamps).
3. **It saves.** The guest identity persists on the device so the points are still there when they come back. Guest = an account that just has no name yet.
4. **The tell.** Once a guest has points, the player tells them they have an account in everything but name: claim a name and password to lock it in.
5. **The merge.** Claiming merges the guest's points into the named account. Same merge if they sign into an existing name: guest points fold in, nothing is lost.

Decided (Dec 4, 09:40): guests are numbered in order, starting with **Guest 1** (Guest 1, Guest 2, ...). Individual rows on the board.

Open decisions (his, at build time):
- The nudge moment: first points earned, or after a threshold (a finish, or X minutes).
- Guest identity seed: device token; clearing storage spawns a fresh guest (accepted risk; scoring caps bound the damage).

Status: SHIPPED Dec 4, 2026 as V3.2.0 on Doucet's "ship it." Guests are real listener rows (is_guest flag + guest_counter for numbering), minted by startGuest, scored through the same logPlay path, shown on the board, converted in place on a new-name claim, and folded (plays/days/hearts + recompute) on sign-in to an existing name. The nudge fires once the guest has points (score > 0 on their road).
