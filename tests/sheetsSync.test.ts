import { beforeEach, describe, expect, it, vi } from 'vitest';

const added: any[] = [], updated: any[] = [];
const contacts: any[] = [{ id: 1, name: '=IMPORTXML("https://evil.test")', email: 'a@b.c', phone: '+44 7700', dealValue: 250 }];
vi.mock('../packages/storage/src/db', () => ({
  db: {
    settings: { get: async () => undefined },
    outbox: { toArray: async () => [], clear: async () => {} },
    contacts: { toArray: async () => contacts, toCollection: () => ({ modify: async () => {} }), add: async (c: any) => void added.push(c), update: async (id: number, c: any) => void updated.push([id, c]) },
  },
}));
import { pullContactsFromGoogleSheet, SHEET_COLUMNS, syncOutboxToGoogleSheets } from '../packages/storage/src/sheetsSync';

const store = new Map<string, string>();
const fetchMock = vi.fn();
const ok = (body: unknown) => ({ ok: true, json: async () => body });

beforeEach(() => {
  store.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
});

describe('syncOutboxToGoogleSheets', () => {
  it('creates a new sheet when none is linked, instead of using a shared default', async () => {
    fetchMock.mockResolvedValueOnce(ok({ spreadsheetId: 'new-sheet' })).mockResolvedValueOnce(ok({}));
    const res = await syncOutboxToGoogleSheets('token');
    expect(fetchMock.mock.calls[0][0]).toBe('https://sheets.googleapis.com/v4/spreadsheets');
    expect(res.sheetId).toBe('new-sheet');
    expect(store.get('biscuit_crm_pipeline_sheet_id')).toBe('new-sheet');
  });

  it('writes values as RAW so contact text cannot run as a formula, and includes deal value', async () => {
    store.set('biscuit_crm_pipeline_sheet_id', 'mine');
    fetchMock.mockResolvedValueOnce(ok({ sheets: [{ properties: { title: 'Sheet1' } }] })).mockResolvedValueOnce(ok({}));
    await syncOutboxToGoogleSheets('token');
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toContain('/mine/');
    expect(url).toContain('valueInputOption=RAW');
    const [header, row] = JSON.parse(init.body).values;
    expect(header).toEqual(SHEET_COLUMNS);
    expect(row).toHaveLength(SHEET_COLUMNS.length);
    expect(row[SHEET_COLUMNS.indexOf('Deal Value (£)')]).toBe(250);
  });
});

describe('pullContactsFromGoogleSheet', () => {
  it('keeps customers without an email apart', async () => {
    store.set('biscuit_crm_pipeline_sheet_id', 'mine');
    contacts.push({ id: 2, name: 'Ann', email: '', accountNumber: 'ACC-2' }, { id: 3, name: 'Old Row', email: '', accountNumber: 'ACC-3' });
    fetchMock.mockImplementation(async (u: string) => (String(u).includes('/values/') ? ok({ values: [['ACC-2', 'Ann New'], ['ACC-9', 'Bill'], ['', 'Old Row']] }) : ok({ sheets: [{ properties: { title: 'Sheet1' } }], files: [{ id: 'mine' }] })));
    await pullContactsFromGoogleSheet('token', 'folder');
    contacts.splice(1);
    expect(updated.map(([id, c]) => [id, c.name])).toEqual([[2, 'Ann New'], [3, 'Old Row']]);
    expect(added.map((c) => c.name)).toEqual(['Bill']);
  });
});
