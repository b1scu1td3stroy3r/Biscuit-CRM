import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../packages/storage/src/db';
import { applyFollowUp, planFollowUp, suggestedNextStep } from '../packages/storage/src/callFollowUp';

const base = { name: 'Jo Example', company: 'Example Ltd' };

describe('after a call', () => {
  it('suggests the usual next step for each outcome', () => {
    expect(suggestedNextStep('Spoke with DM')).toBe('quote');
    expect(suggestedNextStep('Left Voicemail')).toBe('callback');
    expect(suggestedNextStep('Busy / No Answer')).toBe('callback');
    expect(suggestedNextStep('Wrong Number')).toBe('none');
  });

  it('a callback makes a task for the next working day and moves a lead to Callback', () => {
    // Friday 2026-12-25 → next working day is Monday 28th.
    const p = planFollowUp({ ...base, stage: 'Lead' }, 'callback', { today: '2026-12-25', assignee: 'Alex' });
    expect(p.task).toMatchObject({ title: 'Call back Jo Example (Example Ltd)', assignee: 'Alex', dueDate: '2026-12-28', status: 'Backlog', projectId: 'sales' });
    expect(p.stage).toBe('Callback');
  });

  it('keeps a chosen date, and never moves a customer backwards', () => {
    const p = planFollowUp({ ...base, stage: 'Sales' }, 'callback', { today: '2026-12-21', dueOn: '2027-01-05', assignee: 'Alex' });
    expect(p.task?.dueDate).toBe('2027-01-05');
    expect(p.stage).toBeNull();
    expect(planFollowUp({ ...base, stage: 'Customer Service' }, 'not_interested', { today: '2026-12-21', assignee: 'Alex' })).toEqual({ task: null, stage: null, saidYes: false });
  });

  it('a quote is high priority and moves a prospect to Lead; not interested sends a lead to Win-backs', () => {
    const q = planFollowUp({ ...base, stage: 'Prospect' }, 'quote', { today: '2026-12-21', assignee: 'Alex', department: 'Sales' });
    expect(q.task).toMatchObject({ title: 'Send a quote to Jo Example (Example Ltd)', priority: 'High' });
    expect(q.stage).toBe('Lead');
    expect(planFollowUp({ ...base, stage: 'Lead' }, 'not_interested', { today: '2026-12-21', assignee: 'Alex' }).stage).toBe('Winback');
    expect(planFollowUp({ ...base, stage: 'Lead' }, 'none', { today: '2026-12-21', assignee: 'Alex' })).toEqual({ task: null, stage: null });
  });

  describe('saving', () => {
    beforeEach(async () => { await Promise.all([db.tasks.clear(), db.contacts.clear(), db.outbox.clear()]); });
    it('adds the task and moves the contact, queued for sync', async () => {
      const id = await db.contacts.add({ name: 'Jo Example', company: 'Example Ltd', stage: 'Lead', accountNumber: 'ACC-9' } as any);
      const plan = planFollowUp({ ...base, stage: 'Lead' }, 'callback', { today: '2026-12-21', assignee: 'Alex' });
      const res = await applyFollowUp(id, plan);
      expect(res.stage).toBe('Callback');
      expect((await db.tasks.get(res.taskId!))?.title).toBe('Call back Jo Example (Example Ltd)');
      expect((await db.contacts.get(id))?.stage).toBe('Callback');
      expect(await db.outbox.count()).toBe(1);
    });
    it('a yes is recorded with a task to get the order, and “not interested” takes it back', async () => {
      const id = await db.contacts.add({ name: 'Jo Example', stage: 'Callback', accountNumber: 'ACC-9' } as any);
      const after = async (step: any) => { await applyFollowUp(id, planFollowUp({ ...base, stage: 'Callback' }, step, { today: '2026-12-21', assignee: 'Alex' })); return db.contacts.get(id); };
      expect(await after('said_yes')).toMatchObject({ stage: 'Lead', saidYesAt: expect.stringMatching(/^20/) });
      expect((await db.tasks.toArray())[0]).toMatchObject({ title: 'Get the order from Jo Example (Example Ltd)', priority: 'High' });
      expect((await after('callback'))!.saidYesAt).toBeTruthy();
      expect((await after('not_interested'))!.saidYesAt).toBe('');
    });
  });
});
