import { workspaceIsCurrent } from './workspace';
import { db } from './db';
import { readableSheetAllowed } from './backupLock';
import { randomRef } from './refs';
import { homeUnit } from './homeCurrency';

const STORAGE_KEY_SHEET_ID = 'biscuit_crm_pipeline_sheet_id';

export const SHEET_COLUMNS = [
  'Account Number',
  'Contact Name',
  'Company Name',
  'CRN (Optional)',
  'Email',
  'Phone',
  'Lifecycle Stage',
  'Account Manager',
  'Billing Address',
  'Shipping Address',
  'Internal Notes',
  'Updated Timestamp',
  `Deal Value (${homeUnit()})`
];

export async function pullContactsFromGoogleSheet(accessToken: string, folderId: string) {
  const sheetId = localStorage.getItem(STORAGE_KEY_SHEET_ID);
  if (!sheetId) {
    throw new Error('No Google Sheet is linked to this browser yet. Sync once to create one.');
  }

  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (!metaRes.ok) {
    const err = await metaRes.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to access spreadsheet (Status: ${metaRes.status})`);
  }

  const metaData = await metaRes.json();
  const firstSheetTitle = metaData.sheets?.[0]?.properties?.title || 'Sheet1';

  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(firstSheetTitle)}!A2:M?majorDimension=ROWS`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to read rows from sheet "${firstSheetTitle}"`);
  }

  const data = await res.json();
  const rows = data.values || [];
  let importedCount = 0;

  const existingContacts = await db.contacts.toArray();
  // The same customer: by email, else account number, else exact name. Two blank emails are never a match.
  const low = (v?: string) => String(v || '').trim().toLowerCase();
  const keysOf = (c: { email?: string; accountNumber?: string; name?: string; company?: string }) => [low(c.email) && `email:${low(c.email)}`, c.accountNumber && `account:${c.accountNumber}`, `name:${low(c.name)}|${low(c.company)}`].filter(Boolean) as string[];
  const known = new Map<string, (typeof existingContacts)[number] | null>();
  for (const c of existingContacts) for (const k of keysOf(c)) if (!known.has(k)) known.set(k, c);

  for (const r of rows) {
    if (!r[1]) continue;
    const accountNumber = r[0] || randomRef('ACC');
    const name = r[1];
    const company = r[2] || '';
    const crn = r[3] || '';
    const email = r[4] || '';
    const phone = r[5] || '';
    const stage = (r[6] as any) || 'Lead';
    const accountManager = r[7] || '';
    const billingAddress = r[8] || '';
    const shippingAddress = r[9] || '';
    const internalNotes = r[10] || '';
    const updatedAt = r[11] || new Date().toISOString();

    const key = keysOf({ email, accountNumber: r[0], name, company })[0];
    if (!known.has(key)) {
      await db.contacts.add({
        accountNumber,
        name,
        company,
        crn,
        email,
        phone,
        stage,
        accountManager,
        billingAddress,
        shippingAddress,
        internalNotes,
        synced: true,
        updatedAt,
      });
      known.set(key, null);
      importedCount++;
    } else {
      const existing = known.get(key);
      if (existing?.id) {
        await db.contacts.update(existing.id, {
          accountNumber: existing.accountNumber || accountNumber,
          name,
          company,
          crn,
          phone: phone || existing.phone,
          stage: stage || existing.stage,
          accountManager: accountManager || existing.accountManager,
          billingAddress: billingAddress || existing.billingAddress,
          shippingAddress: shippingAddress || existing.shippingAddress,
          internalNotes: internalNotes || existing.internalNotes,
          synced: true,
          updatedAt,
        });
      }
    }
  }

  localStorage.setItem(STORAGE_KEY_SHEET_ID, sheetId);
  return { importedCount, sheetId, totalRows: rows.length };
}

export async function syncOutboxToGoogleSheets(accessToken: string, folderId?: string) {
  const pendingMutations = await db.outbox.toArray();
  const contacts = await db.contacts.toArray();

  if (contacts.length === 0 || !workspaceIsCurrent()) {
    return { syncedCount: 0, sheetId: null };
  }
  // Encrypted backups are no use if every customer is in a readable spreadsheet beside them.
  if (!(await readableSheetAllowed())) {
    await db.outbox.clear(); // only ever counted for the sheet, so it would just grow
    return { syncedCount: 0, sheetId: null };
  }

  let sheetId = localStorage.getItem(STORAGE_KEY_SHEET_ID);

  const metaRes = sheetId
    ? await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      )
    : null;

  let sheetTitle = 'Sheet1';
  if (metaRes?.ok) {
    const metaData = await metaRes.json();
    sheetTitle = metaData.sheets?.[0]?.properties?.title || 'Sheet1';
  } else {
    const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        properties: { title: 'Biscuit_CRM_Pipeline_Master' },
        sheets: [{ properties: { title: 'Sheet1', gridProperties: { rowCount: 100, columnCount: 15 } } }],
      }),
    });

    if (!createRes.ok) {
      const errData = await createRes.json();
      throw new Error(errData.error?.message || 'Failed to create Google Sheet');
    }

    const createdSheet = await createRes.json();
    sheetId = createdSheet.spreadsheetId;
    sheetTitle = 'Sheet1';
    localStorage.setItem(STORAGE_KEY_SHEET_ID, sheetId as string);

    if (folderId && sheetId) {
      try {
        await fetch(`https://www.googleapis.com/drive/v3/files/${sheetId}?addParents=${folderId}&fields=id,parents`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${accessToken}` },
        });
      } catch (e) {
        console.warn('Could not move file to folder:', e);
      }
    }
  }

  const rows = [
    SHEET_COLUMNS,
    ...contacts.map((c) => [
      c.accountNumber || `ACC-${c.id ? 10000 + c.id : '10000'}`,
      c.name || '',
      c.company || '',
      c.crn || '',
      c.email || '',
      c.phone || '',
      c.stage || 'Lead',
      c.accountManager || '',
      c.billingAddress || '',
      c.shippingAddress || '',
      c.internalNotes || '',
      c.updatedAt || new Date().toISOString(),
      c.dealValue ?? '',
    ]),
  ];

  // RAW stores cell text literally. USER_ENTERED would run a contact name such as
  // "=IMPORTXML(...)" as a live formula in the owner's sheet (formula injection).
  const updateRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(sheetTitle)}!A1:M?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range: `${sheetTitle}!A1:M`,
        majorDimension: 'ROWS',
        values: rows,
      }),
    }
  );

  if (!updateRes.ok) {
    const errData = await updateRes.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Failed to update Google Sheet rows (Status ${updateRes.status})`);
  }

  await db.contacts.toCollection().modify({ synced: true });
  await db.outbox.clear();

  return { syncedCount: pendingMutations.length, sheetId };
}
