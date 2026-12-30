# Quality

**Quality** is a tab for the MD, Operations and Procurement, under **More** in the simple view, and can be given to other departments. It's for putting things right, not for blaming anyone.

## A fault, from start to finish

1. **Write it down.** What happened, where it came from, and what was done there and then. **Not written down yet** suggests failed deliveries, returns and complaints from the last 60 days.
2. **Say why, and what will stop it.** Somebody has to own it, with a day it'll be done by.
3. **Mark it as fixed**, and choose when to look again. It's 30 days unless you say.
4. **Check whether it worked.** Somebody other than whoever fixed it has to say, unless you work alone. If it's come back, the fault opens again and keeps what was tried.

A fault isn't closed until step 4. Serious ones are chased after 2 days without a plan, and others after 14.

**Keeps happening** counts faults for each item over the last year, and each fault lists others like it.

## Suppliers

How many orders came late, how many items failed their check, and how many faults, over the last year. There's no mark out of ten: with a handful of orders it would look surer than it is.

An order only counts as late or on time if it has a promised day. Add it under **Procurement → Live Stock Levels → Goods in**. It's on time if all of it had arrived by that day. Changing the day later changes the answer.

## Good to know

- With team sync on, anyone who can open the team's shared space can read faults, including the rough cost. Don't put health details in one: an accident to a person may need its own record, and in the UK some have to be reported to the HSE.
- It helps with the sort of record ISO 9001 asks for. It doesn't make a business certified, and nobody qualified has checked it.
- The ready-made **Quality control** board still works, and is separate.

Data: `faults`, db v69, and `dueBy` on purchase orders. Code: `packages/storage/src/faults.ts`, `components/QualityDesk.tsx`.
