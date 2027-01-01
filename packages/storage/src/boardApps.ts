// packages/storage/src/boardApps.ts
//
// Ready-made apps: a few boards that point at each other, and a dashboard,
// made in one go. "Describe what you need" matches words against this list on
// the computer; there's no AI in it and nothing is sent anywhere.

import { inUK } from './country';
import type { BoardChart } from './dashboards';
import { cleanChecks, Sum, workOut } from './boardSums';
import type { AppIcon } from './ownApps';
import type { BoardScope } from './whiteboard';
import { Field, fromColumns, MAX_FIELDS, Draft, WorkBoard, WorkItem, Ref, totals } from './workBoards';

/** 'item' columns name another board of the same app as `>key`. */
export interface AppBoard { key: string; name: string; about: string; columns: Draft[]; sums?: DraftSum[]; checks?: Record<string, DraftCheck> }
/** A sum or a rule with columns by name, and boards by key. */
type Named<T> = T extends unknown ? Omit<T, 'id'> : never;
export type DraftSum = Named<Sum>;
export interface DraftCheck { must?: boolean; when?: [column: string, choice: string]; min?: number; max?: number; once?: boolean }
export interface AppChart { board: string; by: string; sum?: string; open?: boolean }
export interface BoardApp {
  id: string;
  icon: AppIcon;
  name: string;
  about: string;
  /** Words people might use for it. */
  words: string[];
  /** Holds details about people, so who can see it needs a thought first. */
  careful?: string;
  boards: AppBoard[];
  charts: AppChart[];
}

export const APPS: BoardApp[] = [
  { id: 'vehicles', icon: 'truck', name: 'Vehicle maintenance', about: 'Your vans, cars or lorries, their services and repairs, and drivers’ checks.', words: ['vehicle', 'van', 'car', 'lorry', 'truck', 'fleet', 'driver', 'delivery', 'mot', 'service', 'servicing', 'mileage', 'tyre', 'garage', 'courier', 'taxi', 'minibus'],
    boards: [
      { key: 'v', name: 'Vehicles', about: 'Each vehicle, who drives it and what’s due.', columns: [['Status', 'status', ['On the road:green', 'In for work:amber', 'Off the road:red', 'Sold:!grey']], ['Registration', 'text'], ['Driver', 'person'], ['MOT due', 'date', 'deadline'], ['Service due', 'date'], ['Tax due', 'date'], ['Insurance renews', 'date'], ['Mileage', 'number'], ['Notes', 'notes']], sums: [{ name: 'Spent so far', kind: 'linked', board: 'r', link: 'Vehicle', what: 'total', of: 'Cost' }], checks: { Registration: { once: true } } },
      { key: 'r', name: 'Vehicle repairs and services', about: 'Work asked for, approved, booked and paid for.', columns: [['Status', 'status', ['Asked for:grey', 'Approved:^purple', 'Booked:blue', 'At the garage:amber', 'Done:!green', 'Turned down:!grey']], ['Vehicle', 'item', '>v'], ['Kind', 'status', ['Service:blue', 'MOT:purple', 'Repair:amber', 'Tyres:grey']], ['Asked for by', 'person'], ['Garage', 'text'], ['Needed by', 'date', 'deadline'], ['Cost', 'money'], ['Notes', 'notes']] },
      { key: 'c', name: 'Vehicle checks', about: 'Walk-round checks before driving.', columns: [['Result', 'status', ['Needs fixing:amber', 'Not safe to drive:red', 'All fine:!green', 'Fixed:!blue']], ['Vehicle', 'item', '>v'], ['Checked by', 'person'], ['Checked on', 'date'], ['What’s wrong', 'notes']] },
    ],
    charts: [{ board: 'r', by: 'Vehicle', sum: 'Cost' }, { board: 'r', by: 'Status' }, { board: 'v', by: 'Status' }, { board: 'c', by: 'Result' }] },
  { id: 'lettings', icon: 'house', name: 'Property lettings', about: 'Properties, tenancies, safety certificates and repairs.', words: ['property', 'properties', 'letting', 'landlord', 'tenant', 'tenancy', 'rent', 'rental', 'flat', 'house', 'estate'], careful: 'It holds tenants’ details, so choose who can see it.',
    boards: [
      { key: 'p', name: 'Properties', about: 'Each property and its certificates.', columns: [['Status', 'status', ['Let:green', 'Empty:amber', 'Being done up:blue', 'Sold:!grey']], ['Address', 'text'], ['Looked after by', 'person'], ['Gas safety due', 'date', 'deadline'], ['Electrical check due', 'date'], ['Energy certificate runs out', 'date'], ['Insurance renews', 'date'], ['Notes', 'notes']] },
      { key: 't', name: 'Tenancies', about: 'Who’s renting, from when, and for how much.', columns: [['Status', 'status', ['Applying:grey', 'Living there:green', 'Leaving:amber', 'Ended:!grey']], ['Property', 'item', '>p'], ['Tenant', 'customer'], ['Starts', 'date'], ['Next review', 'date', 'deadline'], ['Rent a month', 'money'], ['Deposit', 'money'], ['Deposit protected', 'tick'], ['Notes', 'notes']] },
      { key: 'r', name: 'Property repairs', about: 'What’s been reported, and who’s fixing it.', columns: [['Status', 'status', ['Reported:grey', 'Booked:blue', 'Waiting for parts:amber', 'Fixed:!green']], ['Property', 'item', '>p'], ['How urgent', 'status', ['Emergency:red', 'Soon:amber', 'When possible:grey']], ['Who’s sorting it', 'person'], ['Tradesperson', 'text'], ['Fix by', 'date', 'deadline'], ['Cost', 'money'], ['Notes', 'notes']] },
    ],
    charts: [{ board: 'r', by: 'Property', sum: 'Cost' }, { board: 'r', by: 'Status' }, { board: 'p', by: 'Status' }, { board: 't', by: 'Status', sum: 'Rent a month' }] },
  { id: 'building', icon: 'hammer', name: 'Building projects', about: 'Sites, materials, inspections and snags.', words: ['building', 'builder', 'construction', 'site', 'snag', 'snagging', 'timber', 'brick', 'concrete', 'plasterboard', 'plastering', 'plasterer', 'joinery', 'joiner', 'carpenter', 'loft', 'kitchen fitting', 'bathroom fitting', 'groundwork', 'contractor', 'subcontractor', 'renovation', 'extension', 'inspection', 'material', 'refurbishment', 'roofing', 'plumbing', 'electrician'],
    boards: [
      { key: 's', name: 'Sites', about: 'Each site, its budget and when it’s due.', columns: [['Stage', 'status', ['Pricing:grey', 'On site:blue', 'Waiting:amber', 'Snagging:purple', 'Handed over:!green']], ['Customer', 'customer'], ['Address', 'text'], ['Project manager', 'person'], ['Starts', 'date'], ['Finish by', 'date', 'deadline'], ['Hours of work', 'hours'], ['Budget', 'money'], ['Progress', 'percent'], ['Notes', 'notes']], sums: [{ name: 'Materials so far', kind: 'linked', board: 'm', link: 'Site', what: 'total', of: 'Cost' }, { name: 'Budget left', kind: 'two', op: 'take', a: 'Budget', b: 'Materials so far' }] },
      { key: 'm', name: 'Site materials', about: 'What each site needs, and whether it’s come.', columns: [['Status', 'status', ['Needed:grey', 'Ordered:blue', 'Late:red', 'On site:!green']], ['Site', 'item', '>s'], ['Supplier', 'text'], ['How many', 'number'], ['Cost', 'money'], ['Needed by', 'date', 'deadline']] },
      { key: 'i', name: 'Site inspections', about: 'Building control, warranty and safety visits.', columns: [['Result', 'status', ['Booked:blue', 'Needs work:amber', 'Failed:red', 'Passed:!green']], ['Site', 'item', '>s'], ['Kind', 'text'], ['Date', 'date', 'deadline'], ['Who’s meeting them', 'person'], ['Notes', 'notes']] },
      { key: 'n', name: 'Snags', about: 'What’s left to put right before handing over.', columns: [['Status', 'status', ['To do:grey', 'Doing:blue', 'Done:!green']], ['Site', 'item', '>s'], ['Where', 'text'], ['Who', 'person'], ['Fix by', 'date', 'deadline'], ['Customer happy', 'tick']] },
    ],
    charts: [{ board: 's', by: 'Stage', sum: 'Budget' }, { board: 'm', by: 'Site', sum: 'Cost' }, { board: 'n', by: 'Site', open: true }, { board: 'i', by: 'Result' }] },
  { id: 'hiring', icon: 'people', name: 'Hiring', about: 'Vacancies, and everyone who applies for them.', words: ['hiring', 'hire staff', 'recruit', 'recruitment', 'vacancy', 'vacancies', 'applicant', 'candidate', 'interview', 'job advert', 'cv'], careful: 'It holds applicants’ details, so choose who can see it, and delete people you don’t need to keep.',
    boards: [
      { key: 'v', name: 'Vacancies', about: 'Jobs you’re trying to fill.', columns: [['Status', 'status', ['Getting ready:grey', 'Open:blue', 'On hold:amber', 'Filled:!green', 'Not filled:!grey']], ['Manager', 'person'], ['Where it’s advertised', 'text'], ['Closes', 'date', 'deadline'], ['Start by', 'date'], ['Link', 'link'], ['Notes', 'notes']] },
      { key: 'a', name: 'Applicants', about: 'Each person, and how far they’ve got.', columns: [['Stage', 'status', ['Applied:grey', 'Phone call:blue', 'Interview:purple', 'Offer:amber', 'Hired:!green', 'Not this time:!red']], ['Vacancy', 'item', '>v'], ['Who’s dealing with it', 'person'], ['Next step on', 'date', 'deadline'], ['Email', 'text'], ['Phone', 'text'], ['Notes', 'notes']] },
    ],
    charts: [{ board: 'a', by: 'Stage' }, { board: 'a', by: 'Vacancy', open: true }, { board: 'v', by: 'Status' }] },
  { id: 'events', icon: 'calendar', name: 'Events', about: 'Events, what has to be done for them, and what they cost.', words: ['event', 'wedding', 'party', 'conference', 'exhibition', 'festival', 'fundraiser', 'catering', 'venue', 'workshop'],
    boards: [
      { key: 'e', name: 'Events', about: 'What’s coming up, where and for whom.', columns: [['Status', 'status', ['Enquiry:grey', 'Confirmed:blue', 'Ready:purple', 'Done:!green', 'Cancelled:!red']], ['Customer', 'customer'], ['Venue', 'text'], ['Date', 'date', 'deadline'], ['Guests', 'number'], ['Organiser', 'person'], ['Price agreed', 'money'], ['Notes', 'notes']] },
      { key: 't', name: 'Event jobs', about: 'Everything to do before the day.', columns: [['Status', 'status', ['To do:grey', 'Doing:blue', 'Done:!green']], ['Event', 'item', '>e'], ['Who', 'person'], ['By', 'date', 'deadline'], ['Hours of work', 'hours']] },
      { key: 'c', name: 'Event costs', about: 'Suppliers, and what they’re charging.', columns: [['Status', 'status', ['Quoted:grey', 'Booked:blue', 'Paid:!green']], ['Event', 'item', '>e'], ['Supplier', 'text'], ['Cost', 'money'], ['Pay by', 'date', 'deadline']] },
    ],
    charts: [{ board: 'c', by: 'Event', sum: 'Cost' }, { board: 't', by: 'Event', open: true }, { board: 'e', by: 'Status', sum: 'Price agreed' }] },
  { id: 'software', icon: 'code', name: 'Software development', about: 'Releases, features and bugs, with sprints.', words: ['software', 'app development', 'developer', 'bug', 'sprint', 'release', 'feature', 'backlog', 'agile', 'website build', 'programming', 'code'],
    boards: [
      { key: 'r', name: 'Releases', about: 'Versions, and when they go out.', columns: [['Status', 'status', ['Planned:grey', 'In progress:blue', 'Testing:amber', 'Released:!green']], ['Version', 'text'], ['Starts', 'date'], ['Goes out', 'date', 'deadline'], ['Owner', 'person'], ['What’s new', 'notes']] },
      { key: 'f', name: 'Features', about: 'What you’re building.', columns: [['Status', 'status', ['Backlog:grey', 'Ready:purple', 'In progress:blue', 'In review:amber', 'Done:!green']], ['Release', 'item', '>r'], ['Sprint', 'text'], ['Developer', 'person'], ['Points', 'number'], ['Hours of work', 'hours'], ['Starts', 'date'], ['Due', 'date', 'deadline'], ['Link', 'link']] },
      { key: 'b', name: 'Bugs', about: 'What’s broken, and how badly.', columns: [['Status', 'status', ['New:grey', 'Confirmed:purple', 'Fixing:blue', 'Fixed:!green', 'Won’t fix:!grey']], ['How bad', 'status', ['Critical:red', 'High:amber', 'Normal:blue', 'Low:grey']], ['Fixed in', 'item', '>r'], ['Reported by', 'customer'], ['Developer', 'person'], ['Fix by', 'date', 'deadline'], ['Hours of work', 'hours'], ['Steps to see it', 'notes']] },
    ],
    charts: [{ board: 'f', by: 'Release', sum: 'Points' }, { board: 'f', by: 'Status' }, { board: 'b', by: 'How bad', open: true }, { board: 'b', by: 'Developer', open: true }] },
  { id: 'loans', icon: 'key', name: 'Lending and hiring out', about: 'Things you lend or hire out, and who’s got them.', words: ['loan', 'lend', 'lending', 'hire out', 'tool', 'equipment', 'kit', 'key', 'laptop', 'asset', 'borrow', 'library', 'costume', 'plant hire'],
    boards: [
      { key: 'k', name: 'Things to lend', about: 'What you have, and what state it’s in.', columns: [['Status', 'status', ['In:green', 'Out:blue', 'Being mended:amber', 'Lost or sold:!grey']], ['Number', 'text'], ['Where it lives', 'text'], ['Worth', 'money'], ['Check due', 'date', 'deadline'], ['Notes', 'notes']] },
      { key: 'l', name: 'Loans', about: 'Who has what, and when it’s due back.', columns: [['Status', 'status', ['Booked:grey', 'Out:blue', 'Back:!green']], ['What', 'item', '>k'], ['Customer', 'customer'], ['Or a colleague', 'person'], ['Starts', 'date'], ['Due back', 'date', 'deadline'], ['Charge', 'money'], ['Came back damaged', 'tick']] },
    ],
    charts: [{ board: 'k', by: 'Status' }, { board: 'l', by: 'What', sum: 'Charge' }, { board: 'l', by: 'Customer', open: true }] },
  { id: 'safety', icon: 'shield', name: 'Health and safety', about: 'Risks, what you’re doing about them, and accidents.', words: ['health and safety', 'safety', 'risk', 'risk assessment', 'hazard', 'accident', 'incident', 'near miss', 'fire', 'first aid', 'compliance'], careful: 'Accidents can say something about a person’s health. Choose who can see it, and leave medical details out.',
    boards: [
      { key: 'r', name: 'Risks', about: 'What could go wrong, and when to look at it again.', columns: [['How serious', 'status', ['High:red', 'Medium:amber', 'Low:blue', 'No longer a risk:!green']], ['Where', 'text'], ['Who could be hurt', 'text'], ['What’s in place', 'notes'], ['Owner', 'person'], ['Look at again by', 'date', 'deadline']] },
      { key: 'i', name: 'Accidents and near misses', about: 'What happened, and what changed because of it.', get columns(): Draft[] { return [['Status', 'status', ['Reported:grey', 'Looking into it:blue', 'Closed:!green']], ['Kind', 'status', ['Near miss:blue', 'Accident:amber', 'Damage:grey']], ['Risk', 'item', '>r'], ['Happened on', 'date'], ['Where', 'text'], ['Who’s looking into it', 'person'], [inUK() ? 'Reported to HSE' : 'Reported to the regulator', 'tick'], ['What happened', 'notes']]; } },
      { key: 'a', name: 'Safety jobs', about: 'Things to put right.', columns: [['Status', 'status', ['To do:grey', 'Doing:blue', 'Done:!green']], ['Risk', 'item', '>r'], ['Who', 'person'], ['By', 'date', 'deadline'], ['Hours of work', 'hours']] },
    ],
    charts: [{ board: 'r', by: 'How serious' }, { board: 'a', by: 'Who', open: true }, { board: 'i', by: 'Kind' }] },
  { id: 'equipment', icon: 'wrench', name: 'Equipment maintenance', about: 'Machines and equipment, when they’re serviced, and faults people report.', words: ['machine', 'machinery', 'equipment maintenance', 'equipment', 'maintenance', 'breakdown', 'calibration', 'boiler', 'forklift', 'plant', 'broken', 'fault', 'service', 'servicing'],
    boards: [
      { key: 'e', name: 'Machines and equipment', about: 'Each machine, where it is, and when it’s next serviced.', columns: [['Status', 'status', ['Working:green', 'Needs a look:amber', 'Out of use:red', 'Got rid of:!grey']], ['Make and model', 'text'], ['Serial number', 'text'], ['Where it is', 'text'], ['Looked after by', 'person'], ['Next service', 'date', 'deadline'], ['Warranty ends', 'date'], ['Notes', 'notes']], sums: [{ name: 'Spent so far', kind: 'linked', board: 's', link: 'Machine', what: 'total', of: 'Cost' }, { name: 'Warranty left', kind: 'days', a: 'Warranty ends', way: 'until' }], checks: { 'Serial number': { once: true } } },
      { key: 's', name: 'Services and mending', about: 'Work booked and done on each machine.', columns: [['Status', 'status', ['To book:grey', 'Booked:blue', 'Waiting for parts:amber', 'Done:!green']], ['Machine', 'item', '>e'], ['Kind', 'status', ['Service:blue', 'Repair:amber', 'Calibration:purple']], ['Who’s doing it', 'text'], ['Due', 'date', 'deadline'], ['Hours of work', 'hours'], ['Cost', 'money'], ['Notes', 'notes']] },
      { key: 'f', name: 'Machine faults', about: 'What’s been reported, and whether it’s safe to use.', columns: [['Status', 'status', ['Reported:grey', 'Looking into it:blue', 'Mended:!green', 'Nothing wrong:!grey']], ['Machine', 'item', '>e'], ['Safe to use', 'status', ['Yes:green', 'With care:amber', 'No, stop using it:red']], ['Reported by', 'person'], ['Seen on', 'date'], ['What’s wrong', 'notes']] },
    ],
    charts: [{ board: 'e', by: 'Status' }, { board: 's', by: 'Machine', sum: 'Cost' }, { board: 'f', by: 'Safe to use', open: true }, { board: 's', by: 'Status' }] },
  { id: 'quality', icon: 'tick', name: 'Quality control', about: 'What you check, what fails, and how you put it right.', words: ['quality', 'quality control', 'quality check', 'defect', 'reject', 'fail', 'batch check', 'tolerance', 'rework', 'iso 9001', 'corrective action'],
    boards: [
      { key: 's', name: 'What we check', about: 'Each product or job, and what good looks like.', columns: [['Status', 'status', ['In use:green', 'Being changed:amber', 'Not made now:!grey']], ['Stock item', 'stock'], ['What it has to meet', 'notes'], ['How often', 'text'], ['Owner', 'person'], ['Review by', 'date', 'deadline'], ['Link', 'link']] },
      { key: 'c', name: 'Quality checks', about: 'Each check, and how it went.', columns: [['Result', 'status', ['To do:grey', 'Failed:red', 'Passed with notes:!amber', 'Passed:!green']], ['What was checked', 'item', '>s'], ['Batch or job number', 'text'], ['Checked by', 'person'], ['Check by', 'date', 'deadline'], ['How many checked', 'number'], ['How many failed', 'number'], ['Notes', 'notes']], checks: { Notes: { must: true, when: ['Result', 'Failed'] } } },
      { key: 'f', name: 'Problems to put right', about: 'Why something failed, and what will stop it happening again.', columns: [['Status', 'status', ['Open:red', 'Finding out why:amber', 'Fixing:blue', 'Fixed:!green']], ['What', 'item', '>s'], ['Found in', 'item', '>c'], ['Who’s dealing with it', 'person'], ['Fix by', 'date', 'deadline'], ['Cost', 'money'], ['Why it happened', 'notes'], ['What’s changed', 'notes']] },
    ],
    charts: [{ board: 'c', by: 'Result' }, { board: 'c', by: 'What was checked', sum: 'How many failed' }, { board: 'f', by: 'Status' }, { board: 'f', by: 'What', sum: 'Cost' }] },
  { id: 'compliance', icon: 'clipboard', name: 'Compliance inspections', about: 'Rules and licences you have to keep to, inspections, and what they find.', words: ['compliance', 'compliance inspection', 'inspection', 'inspector', 'audit', 'auditor', 'licence', 'license', 'regulation', 'regulator', 'certificate', 'legal requirement'],
    boards: [
      { key: 'r', name: 'Rules and licences', about: 'What you have to keep to, and when it runs out.', columns: [['Status', 'status', ['Up to date:green', 'Needs work:amber', 'Not met:red', 'Doesn’t apply now:!grey']], ['Who sets it', 'text'], ['Reference', 'text'], ['Owner', 'person'], ['Renew by', 'date', 'deadline'], ['Proof', 'link'], ['What it asks for', 'notes']] },
      { key: 'i', name: 'Inspections and audits', about: 'Visits booked and done.', columns: [['Result', 'status', ['Booked:blue', 'Waiting for the report:amber', 'Not passed:red', 'Passed:!green']], ['Rule or licence', 'item', '>r'], ['Inspector', 'text'], ['Date', 'date', 'deadline'], ['Who’s meeting them', 'person'], ['Report', 'link'], ['Notes', 'notes']] },
      { key: 'a', name: 'Inspection findings', about: 'What has to be put right, by when.', columns: [['Status', 'status', ['To do:grey', 'Doing:blue', 'Done:!green']], ['Inspection', 'item', '>i'], ['How serious', 'status', ['Serious:red', 'Minor:amber', 'Advice:blue']], ['Who', 'person'], ['Put right by', 'date', 'deadline'], ['What was done', 'notes']] },
    ],
    charts: [{ board: 'r', by: 'Status' }, { board: 'i', by: 'Result' }, { board: 'a', by: 'How serious', open: true }, { board: 'a', by: 'Who', open: true }] },
  { id: 'suppliers', icon: 'star', name: 'Supplier assessments', about: 'Suppliers you rely on, how you score them, and problems you’ve had.', words: ['supplier', 'supplier assessment', 'supplier review', 'vendor', 'subcontractor check', 'approved supplier', 'supply chain', 'due diligence'],
    boards: [
      { key: 's', name: 'Suppliers we assess', about: 'Who they are, and whether you’re happy to use them.', columns: [['Status', 'status', ['Being checked:grey', 'Approved:^green', 'Use with care:amber', 'Don’t use:!red']], ['Supplier', 'supplier'], ['What they supply', 'text'], ['How much we rely on them', 'status', ['A lot:red', 'Somewhat:amber', 'A little:grey']], ['Owner', 'person'], ['Next assessment', 'date', 'deadline'], ['Insurance runs out', 'date'], ['Website', 'link'], ['Notes', 'notes']], sums: [{ name: 'Average for quality', kind: 'linked', board: 'a', link: 'Supplier', what: 'average', of: 'Quality' }, { name: 'Problems so far', kind: 'linked', board: 'p', link: 'Supplier', what: 'count' }] },
      { key: 'a', name: 'Supplier scores', about: 'Each assessment, with marks out of 10.', columns: [['Status', 'status', ['To do:grey', 'Waiting for them:amber', 'Finished:!green']], ['Supplier', 'item', '>s'], ['Assessed by', 'person'], ['Due', 'date', 'deadline'], ['Quality', 'number'], ['On time', 'number'], ['Price', 'number'], ['Service', 'number'], ['What we found', 'notes']], checks: { Quality: { min: 0, max: 10 }, 'On time': { min: 0, max: 10 }, Price: { min: 0, max: 10 }, Service: { min: 0, max: 10 } } },
      { key: 'p', name: 'Supplier problems', about: 'Late, wrong or damaged, and how it was settled.', columns: [['Status', 'status', ['Open:red', 'With them:amber', 'Settled:!green']], ['Supplier', 'item', '>s'], ['Kind', 'status', ['Late:amber', 'Wrong:blue', 'Damaged:red', 'Overcharged:purple']], ['Happened on', 'date'], ['Who’s dealing with it', 'person'], ['Cost to us', 'money'], ['Notes', 'notes']] },
    ],
    charts: [{ board: 's', by: 'Status' }, { board: 'p', by: 'Supplier' }, { board: 'p', by: 'Supplier', sum: 'Cost to us' }, { board: 'a', by: 'Status' }] },
  { id: 'welcome', icon: 'handshake', name: 'Customer onboarding', about: 'Everything between a customer saying yes and being up and running.', words: ['onboarding', 'onboard', 'new customer', 'new client', 'welcome', 'set up customers', 'customer set-up', 'implementation', 'go live', 'kick-off'],
    boards: [
      { key: 'c', name: 'Customers being set up', about: 'Who’s starting, and how far they’ve got.', columns: [['Stage', 'status', ['Welcome:grey', 'Setting up:blue', 'Waiting for them:amber', 'Up and running:!green', 'Pulled out:!red']], ['Customer', 'customer'], ['Looked after by', 'person'], ['Starts', 'date'], ['Up and running by', 'date', 'deadline'], ['Contract signed', 'tick'], ['Notes', 'notes']] },
      { key: 's', name: 'Set-up steps', about: 'What has to happen for each one.', columns: [['Status', 'status', ['To do:grey', 'Doing:blue', 'Waiting for them:amber', 'Done:!green']], ['For', 'item', '>c'], ['Who', 'person'], ['By', 'date', 'deadline'], ['Hours of work', 'hours'], ['Notes', 'notes']] },
      { key: 'q', name: 'Settling-in calls', about: 'How they’re finding it, after they start.', columns: [['How they feel', 'status', ['To ring:grey', 'Unhappy:red', 'Not sure:!amber', 'Happy:!green']], ['For', 'item', '>c'], ['Who’s ringing', 'person'], ['Ring on', 'date', 'deadline'], ['What they said', 'notes']] },
    ],
    charts: [{ board: 'c', by: 'Stage' }, { board: 's', by: 'For', open: true }, { board: 'q', by: 'How they feel' }, { board: 's', by: 'Who', open: true }] },
  { id: 'assets', icon: 'laptop', name: 'Things the business owns', about: 'What you own, who has it, and what it’s worth.', words: ['asset', 'asset register', 'asset management', 'asset list', 'company property', 'things we own', 'furniture', 'laptop', 'phone', 'insurance list', 'stocktake'],
    boards: [
      { key: 'a', name: 'Things we own', about: 'Each thing, where it is, and what it’s worth.', columns: [['Status', 'status', ['In use:green', 'Spare:blue', 'Being mended:amber', 'Missing:red', 'Sold or thrown away:!grey']], ['Kind', 'status', ['Computer:blue', 'Phone:purple', 'Furniture:grey', 'Tool:amber', 'Other:grey']], ['Asset number', 'text'], ['Who has it', 'person'], ['Where it is', 'text'], ['Bought on', 'date'], ['Paid', 'money'], ['Worth now', 'money'], ['Look at again by', 'date', 'deadline'], ['Notes', 'notes']], checks: { 'Asset number': { once: true } } },
      { key: 'h', name: 'Handovers', about: 'What was given to whom, and when it came back.', columns: [['Status', 'status', ['With them:blue', 'Due back:amber', 'Given back:!green']], ['What', 'item', '>a'], ['Who to', 'person'], ['Given on', 'date'], ['Back by', 'date', 'deadline'], ['State it was in', 'notes']] },
    ],
    charts: [{ board: 'a', by: 'Kind', sum: 'Worth now', open: true }, { board: 'a', by: 'Status' }, { board: 'h', by: 'Who to', open: true }, { board: 'a', by: 'Who has it', open: true }] },
];

const words = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
/** The apps closest to what someone typed, best first. Empty if nothing's close: better than a wrong guess. */
export function suggestApps(text: string, apps: BoardApp[] = APPS): BoardApp[] {
  const t = words(text);
  // "vans", "driver's" and "servicing" count for "van", "driver" and "service".
  const has = (w: string) => { const x = words(w).trim(); return new RegExp(` ${x.replace(/y$/, '(y|ies)').replace(/e$/, 'e?')}(s|es|ing)? `, 'u').test(t); };
  const score = (a: BoardApp) => [...new Set([a.name.toLowerCase(), ...a.words])].reduce((n, w) => n + (has(w) ? w.split(' ').length : 0), 0);
  return apps.map((a) => ({ a, n: score(a) })).filter((x) => x.n > 0).sort((x, y) => y.n - x.n).slice(0, 3).map((x) => x.a);
}

/** What someone changed before making it: its name and icon, what its boards are called, and any they don't want. */
export interface AppChoices { name?: string; icon?: AppIcon; names?: Record<string, string>; without?: string[] }
export interface Plan { boards: WorkBoard[]; charts: BoardChart[] }
/** The boards and charts an app makes, with their links in place. Names already used get a number. */
export function planApp(app: BoardApp, o: AppChoices & { scope: BoardScope; taken: string[]; newId: () => string; at: string; by: string; byId?: number }): Plan {
  const wanted = app.boards.filter((b) => !o.without?.includes(b.key));
  if (!wanted.length) throw new Error('Keep at least one board.');
  const ids = new Map(wanted.map((b) => [b.key, o.newId()]));
  const taken = new Set(o.taken.map((n) => n.trim().toLowerCase()));
  const free = (name: string) => { let n = name; for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${name} ${i}`; taken.add(n.toLowerCase()); return n; };
  const label = free(o.name?.trim().slice(0, 56) || app.name);
  const boards = wanted.map((b): WorkBoard => {
    // A link to a board that's been left out goes with it.
    const columns = b.columns.filter(([, , x]) => !(typeof x === 'string' && x.startsWith('>') && !ids.has(x.slice(1))));
    const fields = fromColumns(columns, o.newId, (key) => ids.get(key));
    if (fields.length > MAX_FIELDS) throw new Error(`${b.name} has too many columns.`);
    return { id: ids.get(b.key)!, name: free(o.names?.[b.key]?.trim().slice(0, 76) || b.name), about: b.about, app: label, scope: o.scope, fields, createdById: o.byId, createdAt: o.at, updatedAt: o.at, updatedBy: o.by };
  });
  // Sums and rules point at columns by name until now. One that needs a board that's been left out goes too.
  const idOf = (b: WorkBoard | undefined, name: string) => (b?.fields.find((f) => f.name === name) ?? b?.sums?.find((s) => s.name === name))?.id ?? '';
  const total = (s: DraftSum) => s.kind === 'linked';
  for (const pass of [false, true]) wanted.forEach((b, n) => {
    const on = boards[n];
    for (const s of b.sums ?? []) {
      if (total(s) !== pass) continue;
      const other = s.kind === 'linked' ? boards.find((x) => x.id === ids.get(s.board)) : undefined;
      on.sums = [...(on.sums ?? []), { ...s, id: o.newId(), ...(s.kind === 'linked' ? { board: other?.id ?? '', link: idOf(other, s.link), ...(s.of ? { of: idOf(other, s.of) } : {}) } : { a: s.a, ...(s.kind === 'two' ? { b: s.b } : {}) }) } as Sum];
    }
  });
  wanted.forEach((b, n) => {
    const on = boards[n];
    on.sums = on.sums?.map((s) => (s.kind === 'linked' ? s : ({ ...s, a: idOf(on, s.a), ...(s.kind === 'two' ? { b: idOf(on, s.b) } : {}) } as Sum)));
    const works = new Set(workOut(boards.map((board) => ({ board, items: [] })), '2000-01-01')[n].board.fields.filter((f) => !f.broken).map((f) => f.id));
    on.sums = b.sums?.flatMap((d) => on.sums!.find((s) => s.name === d.name && works.has(s.id)) ?? []);
    if (!on.sums?.length) delete on.sums;
    const checks = cleanChecks(Object.fromEntries(Object.entries(b.checks ?? {}).map(([name, { when, ...c }]) => { const w = when && on.fields.find((f) => f.name === when[0]); return [idOf(on, name), { ...c, ...(when ? { when: { field: w?.id, is: w?.options?.find((x) => x.label === when[1])?.id } } : {}) }]; })), on.fields);
    if (Object.keys(checks).length) on.checks = checks;
  });
  const field = (key: string, name: string): Field | undefined => {
    if (!app.boards.find((b) => b.key === key)?.columns.some((c) => c[0] === name)) throw new Error(`${app.name}: no column called ${name}.`);
    return boards.find((b) => b.id === ids.get(key))?.fields.find((x) => x.name === name);
  };
  const charts = app.charts.flatMap((c): BoardChart[] => {
    const by = field(c.board, c.by), sum = c.sum ? field(c.board, c.sum) : undefined;
    return by && (!c.sum || sum) ? [{ boardId: ids.get(c.board)!, by: by.id, ...(sum ? { sum: sum.id } : {}), ...(c.open ? { open: true } : {}) }] : [];
  });
  return { boards, charts };
}

/** Items on other boards that point at this one: a van's repairs, a site's snags. Boards that could point here but don't yet are included, so one can be added. */
export function pointingAt(boards: { board: WorkBoard; items: WorkItem[] }[], boardId: string, itemId: string): { board: WorkBoard; field: Field; items: WorkItem[]; totals: { name: string; text: string }[] }[] {
  return boards.flatMap(({ board, items }) => board.fields.filter((f) => f.type === 'item' && f.boardId === boardId).map((field) => {
    const mine = items.filter((i) => (i.values[field.id] as Ref | undefined)?.id === itemId);
    const sums = totals(board, mine);
    return { board, field, items: mine, totals: board.fields.filter((f) => (f.type === 'money' || f.type === 'hours') && sums[f.id]).map((f) => ({ name: f.name, text: sums[f.id] })) };
  }));
}
