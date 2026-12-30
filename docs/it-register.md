# Kit, access and security

IT Helpdesk → **Kit, access and security** (**More → Help and support** in the simple view). A list of what the business's IT is made of, and what's been left undone.

**Biscuit CRM can't reach any of these systems.** It doesn't lock anyone out, install updates or make these backups. It keeps the list and reminds you. Never write a password in it.

| Part | What it's for |
| :--- | :--- |
| **Kit** | Laptops, phones and the rest: who has them, warranties, encryption, and when security updates end or were last checked |
| **Software and access** | What you pay for, who can get into it, seats nobody uses, and the last day to cancel before it renews |
| **By person** | Everything one person has. Give a starter the same systems as a colleague, or take back what a leaver has |
| **Backups** | Backups made outside Biscuit CRM: when each last ran, and when you last restored something from it |
| **Changes** | What will change, why, and how you'd undo it. Somebody other than the person who asked has to agree, unless you work alone |
| **Security incidents** | What happened, what's been done, and a 72-hour clock when people's personal details may be involved |

**Needs doing** puts the urgent ones first. A leaver shows as soon as their checklist starts, and as urgent once they've gone. Their [leaver checklist](starters-leavers.md) also lists what they still have beside the kit and account steps.

## Who can see it

- With team sync on, everything but incidents is shared, so anyone who can open the team's shared space could read it.
- **Incidents stay on the computer they're written on**, and in its backups. A note about a break-in could name people or say how it was done.
- Names come from the business's own list of staff, so agreeing to a change shows who pressed the button in Biscuit CRM. It isn't proof against somebody who changes the files.

## The 72 hours

UK law gives a business 72 hours from finding out about a breach of personal details to tell the ICO, unless it's unlikely to harm anyone. An incident can't be closed until that's decided, and deciding it doesn't need reporting asks for the reason. Outside the UK the clock is the same, but the rules may not be. This isn't legal advice.

## Data

`itItems` (shared) and `securityIncidents` (never shared), db v66. Code: `packages/storage/src/itRegister.ts`, `components/ITRegister.tsx`.
