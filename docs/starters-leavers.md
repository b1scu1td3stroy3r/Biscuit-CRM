# Starters, leavers and compliance

Employee Hub → **Hiring, starters & compliance** (HR, managers, directors and the MD).

## Checklists

- Adding someone in **Org Roster** with a start date starts their new-starter checklist. Leave the date blank for people already working here.
- **Start leaver checklist** (Org Roster, or from the Hub) takes their last working day. Their customers and deals are flagged for handover straight away. **Finish and make dormant** is only possible once every required step is ticked; the account then goes dormant and their records are kept.
- Each step has an owner (HR, Manager, IT, Finance, Employee) and a due date counted from the start or leaving date. Steps due within 7 days, and overdue steps, appear under **Needs attention**.
- Leaver checklists show the holiday to pay in their final pay, worked out from the leave records: entitlement earned over the part of the leave year they worked (from their start date if they joined during it), minus days taken.

Default steps follow UK basics: right to work checked before day one (copies kept for the job plus two years), written statement of terms on or before day one, payroll and pension auto-enrolment, final pay with holiday owed and a P45. Biscuit CRM records that these were done; it is not legal advice.

Biscuit CRM can't suspend Google or Microsoft accounts for you. The leaver step says where to do it (Google Admin or Microsoft 365 admin) and reminds you to remove them from the shared Biscuit folder or site.

The kit and account steps list what the leaver still has in [Kit, access and security](it-register.md).

## Compliance and training

Add training, DBS checks, licence checks, certificates, and right-to-work follow-ups for time-limited permission. Each has a done date and an optional expiry. Reminders start 60 days before a right-to-work follow-up and 30 days before anything else. **Renew** adds a new record and keeps the old one as history. Leavers' records are kept but don't raise reminders.

Don't record nationality or immigration details; keep the check itself with your HR records.

## Data

Stored on this device in `peopleChecklists` and `complianceRecords` (db v20), backed up with everything else. Like the roster itself, these aren't team-synced yet: employee records use per-device numbers until the ID migration (docs/migration.md).

Code: `packages/storage/src/peopleOps.ts`, `peopleOpsStore.ts`, `components/PeopleOps.tsx`.
