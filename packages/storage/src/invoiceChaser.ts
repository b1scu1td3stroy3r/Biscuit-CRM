// packages/storage/src/invoiceChaser.ts
//
// Sends due payment reminders by themselves while Biscuit is open, when the
// business has turned that on and allowed email sending. There is no Biscuit
// server holding anyone's mailbox, so "automatic" means: the next time someone
// with finance access has Biscuit open, at most once an hour.

import { db } from './db';
import { reminderDue, reminderEmail } from './invoicing';
import { invoiceFileName, invoicePdf } from './invoicePdf';
import { loadInvoiceSettings } from './invoiceSettings';
import { mailStatus, sendMail } from './mailer';

const LAST_RUN = 'biscuit_chaser_last_run';

export async function sendDueReminders(now = new Date()): Promise<{ sent: number; failed: number; skipped?: string }> {
  const settings = await loadInvoiceSettings();
  if (!settings.autoSendReminders) return { sent: 0, failed: 0, skipped: 'off' };
  const last = Number(localStorage.getItem(LAST_RUN) || 0);
  if (now.getTime() - last < 55 * 60 * 1000) return { sent: 0, failed: 0, skipped: 'recent' };
  const status = await mailStatus();
  if (!status.canSend) return { sent: 0, failed: 0, skipped: 'no-mail' };
  localStorage.setItem(LAST_RUN, String(now.getTime()));

  const today = now.toISOString().slice(0, 10);
  let sent = 0, failed = 0;
  for (const inv of await db.invoices.toArray()) {
    const stage = reminderDue(inv, settings.reminders, today);
    if (!stage) continue;
    // Claim it first, so a second open tab doesn't send it too.
    const claimed = { ...inv, reminders: [...inv.reminders, { stage, sentAt: now.toISOString(), to: inv.customerEmail }], updatedAt: now.toISOString() };
    await db.invoices.put(claimed);
    try {
      const pdf = await invoicePdf(inv, settings.company);
      await sendMail({ to: [inv.customerEmail], ...reminderEmail(inv, stage, settings.company, today), attachments: [{ filename: invoiceFileName(inv, settings.company), contentType: 'application/pdf', data: pdf }] });
      sent++;
      await db.auditLogs.add({ timestamp: now.toISOString(), actor: 'Biscuit (automatic)', action: 'INVOICE_REMINDER_SENT', entityId: inv.number, details: `${stage} for ${inv.number} to ${inv.customerEmail}`, synced: false } as any).catch(() => {});
    } catch {
      await db.invoices.put(inv); // un-claim so it's tried again
      failed++;
    }
  }
  return { sent, failed };
}
