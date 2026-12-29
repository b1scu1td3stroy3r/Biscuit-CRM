// lib/printWindow.ts
//
// Opens a page in a new window and prints it. The window shares Biscuit's
// Content-Security-Policy, which blocks scripts inside the page, so printing is
// started from here instead of by a <script> in the HTML. Escape anything a
// person typed before putting it in the HTML.

export function printHtml(html: string): boolean {
  const w = window.open('', '_blank');
  if (!w) {
    alert('Your browser blocked the print window. Allow pop-ups for Biscuit CRM, then try again.');
    return false;
  }
  w.document.write(html);
  w.document.close();
  w.focus();
  // Let the browser lay the page out first, or some print a blank sheet.
  setTimeout(() => { if (!w.closed) w.print(); }, 250);
  return true;
}
