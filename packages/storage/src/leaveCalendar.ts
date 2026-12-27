// Keeps someone's own calendar in step with their leave. A calendar can refuse
// to delete an entry, and the delete calls report that by returning false, so
// nothing here forgets an entry until the calendar says it has gone.

import { db, LeaveRequest } from './db';
import { typeIsPrivate } from './leave';
import { deleteCalendarEvent, deleteMicrosoftCalendarEvent, syncLeaveToGoogleCalendar, syncLeaveToMicrosoftCalendar } from './calendarSync';

export interface CalendarAccess { provider: 'google' | 'microsoft'; token: string }

const wantsEntry = (r: LeaveRequest) => r.status === 'Approved' && !r.calendarEventId && !typeIsPrivate(r); // asked for on another computer: that one adds it
const wantsRemoval = (r: LeaveRequest) => r.status !== 'Approved' && r.status !== 'Pending' && !!r.calendarEventId;

export const calendarNeedsWork = (mine: LeaveRequest[]) => mine.some(r => wantsEntry(r) || wantsRemoval(r));

/** True only when the entry is no longer in the calendar. */
export async function removeLeaveEntry(cal: CalendarAccess | null, eventId: string): Promise<boolean> {
  if (!cal) return false;
  try {
    return cal.provider === 'google' ? await deleteCalendarEvent(cal.token, eventId) : await deleteMicrosoftCalendarEvent(cal.token, eventId);
  } catch {
    return false;
  }
}

// Saving one entry changes the leave list, which asks for another run while
// this one is still going. One at a time, or the same leave is added twice.
let last: Promise<void> = Promise.resolve();

/** Adds approved leave to the calendar and takes declined leave out. What fails is tried again next time. */
export function syncLeaveCalendar(mine: LeaveRequest[], name: string, access: () => Promise<CalendarAccess | null>): Promise<void> {
  const ids = mine.filter(r => wantsEntry(r) || wantsRemoval(r)).map(r => r.id).filter((id): id is number => id !== undefined);
  last = last.then(() => run(ids, name, access)).catch(() => {});
  return last;
}

async function run(ids: number[], name: string, access: () => Promise<CalendarAccess | null>): Promise<void> {
  let cal: CalendarAccess | null | undefined;
  for (const id of ids) {
    // Read again: an earlier run may have dealt with it, or it may have been cancelled.
    const r = await db.leaveRequests.get(id);
    if (!r || !(wantsEntry(r) || wantsRemoval(r))) continue;
    if (cal === undefined) cal = await access();
    if (!cal) return;
    if (wantsRemoval(r)) {
      if (await removeLeaveEntry(cal, r.calendarEventId!)) await db.leaveRequests.update(id, { calendarEventId: undefined });
      continue;
    }
    try {
      const payload = { employeeName: name, startDate: r.startDate, endDate: r.endDate };
      const eventId = cal.provider === 'google' ? await syncLeaveToGoogleCalendar(cal.token, payload) : await syncLeaveToMicrosoftCalendar(cal.token, payload);
      // Cancelled while the calendar was answering: take the entry straight back out.
      if (eventId && !(await db.leaveRequests.update(id, { calendarEventId: eventId }))) await removeLeaveEntry(cal, eventId);
    } catch {}
  }
}
