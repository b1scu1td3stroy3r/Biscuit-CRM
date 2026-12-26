// packages/storage/src/sendDocument.ts
//
// Emails someone a PDF from the person's own mailbox. If they haven't allowed
// that, the PDF downloads and their mail app opens for them to send it.

import { isEmail, mailStatus, mailtoLink, sendMail } from './mailer';

export function downloadPdf(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function sendDocument(d: { to?: string; subject: string; text: string; pdf: Uint8Array; filename: string }): Promise<{ sent: boolean; message: string }> {
  const to = (d.to || '').trim();
  if (!isEmail(to)) throw new Error('There’s no email address saved for them. Add one first, or download the PDF.');
  const mail = await mailStatus();
  if (mail.canSend) {
    await sendMail({ to: [to], subject: d.subject, text: d.text, attachments: [{ filename: d.filename, contentType: 'application/pdf', data: d.pdf }] });
    return { sent: true, message: `Sent to ${to}${mail.from ? ` from ${mail.from}` : ''}.` };
  }
  downloadPdf(d.pdf, d.filename);
  const a = document.createElement('a');
  a.href = mailtoLink({ to: [to], subject: d.subject, text: d.text });
  a.click();
  return { sent: false, message: 'The PDF has downloaded and an email has opened in your mail app: attach the PDF and send.' };
}
