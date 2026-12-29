import { moment } from './booking';
import { zone } from './country';

export interface CalendarSyncPayload {
  title: string;
  companyName: string;
  startDate: string;
  endDate: string;
  progress: number;
  calendarEventId?: string;
  synced?: boolean;
  updatedAt?: string;
}

export interface LeaveCalendarPayload {
  employeeName: string;
  startDate: string;
  endDate: string;
}

/** Google counts an all-day entry up to, but not including, its end date. */
export function dayAfter(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Colleagues can often read each other's calendars, so the entry only says the
// person is away, never the type of leave or their note.
const LEAVE_TEXT = 'Booked in Biscuit CRM.';

/** An event ID as one part of an address. Left as it is, "../" in one could turn a calendar call into a Drive one. */
function eventPath(id: string): string {
  if (/^\.{0,2}$/.test(id)) throw new Error('That isn’t a calendar event.');
  return encodeURIComponent(id);
}

export async function syncTaskToGoogleCalendar(accessToken: string, task: CalendarSyncPayload): Promise<string> {
  const event = {
    summary: `[Biscuit CRM Milestone] ${task.title} - ${task.companyName}`,
    description: `Project phase for ${task.companyName}.\nProgress: ${task.progress}%\nLast modified: ${task.updatedAt || new Date().toISOString()}`,
    start: {
      date: task.startDate,
    },
    end: {
      date: dayAfter(task.endDate),
    },
  };

  const url = task.calendarEventId
    ? `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventPath(task.calendarEventId)}`
    : 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

  const method = task.calendarEventId ? 'PUT' : 'POST';

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(event),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to sync milestone to Google Calendar (${res.status})`);
  }

  const data = await res.json();
  return data.id;
}

export async function syncLeaveToGoogleCalendar(accessToken: string, leave: LeaveCalendarPayload): Promise<string> {
  const event = {
    summary: `Out of office: ${leave.employeeName}`,
    description: LEAVE_TEXT,
    start: {
      date: leave.startDate,
    },
    end: {
      date: dayAfter(leave.endDate),
    },
    transparency: 'opaque',
  };

  const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(event),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to create OOO event on Google Calendar (${res.status})`);
  }

  const data = await res.json();
  return data.id;
}

export async function deleteCalendarEvent(accessToken: string, eventId: string): Promise<boolean> {
  try {
    const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventPath(eventId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    return res.ok || res.status === 404 || res.status === 410;
  } catch (err) {
    console.warn('Could not delete calendar event:', err);
    return false;
  }
}

// ==========================================
// Microsoft 365 / Microsoft Graph Calendar Sync
// ==========================================

/** An hour on the business's clock. Outlook doesn't know every clock by name, so any but London's goes in UTC. */
function outlookTime(day: string, hour: number): { dateTime: string; timeZone: string } {
  if (zone() !== 'Europe/London') return { dateTime: new Date(moment(day, hour * 60)).toISOString().slice(0, 19), timeZone: 'UTC' };
  return { dateTime: `${day}T${String(Math.floor(hour)).padStart(2, '0')}:${hour % 1 ? '30' : '00'}:00`, timeZone: 'Europe/London' };
}

export async function syncLeaveToMicrosoftCalendar(accessToken: string, leave: LeaveCalendarPayload): Promise<string> {
  const event = {
    subject: `Out of office: ${leave.employeeName}`,
    body: {
      contentType: 'text',
      content: LEAVE_TEXT,
    },
    start: {
      ...outlookTime(leave.startDate, 9),
    },
    end: {
      ...outlookTime(leave.endDate, 17.5),
    },
    showAs: 'oof',
  };

  const res = await fetch('https://graph.microsoft.com/v1.0/me/events', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(event),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to create OOO event on Microsoft 365 (${res.status})`);
  }

  const data = await res.json();
  return data.id;
}

export async function deleteMicrosoftCalendarEvent(accessToken: string, eventId: string): Promise<boolean> {
  try {
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/events/${eventPath(eventId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    return res.ok || res.status === 404 || res.status === 410;
  } catch (err) {
    console.warn('Could not delete Microsoft Calendar event:', err);
    return false;
  }
}
