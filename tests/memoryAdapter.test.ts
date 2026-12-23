import { describe, expect, it } from 'vitest';
import { isRecordId, newRecordId } from '../packages/storage/src/contract/ids';
import { MemoryAdapter, MemoryBackend } from '../packages/storage/src/contract/memoryAdapter';
import { runStorageContract } from './contract/storageContract';

let backend = new MemoryBackend();

runStorageContract('memory', {
  reset: () => {
    backend = new MemoryBackend();
  },
  makeAdapter: (workspaceId) => new MemoryAdapter(workspaceId, backend),
  injectFault: (adapter, kind, times) => (adapter as MemoryAdapter).injectFault(kind, times),
});

describe('record IDs', () => {
  it('are UUIDv7 and unique', () => {
    const ids = new Set(Array.from({ length: 10_000 }, () => newRecordId()));
    expect(ids.size).toBe(10_000);
    for (const id of [...ids].slice(0, 50)) expect(isRecordId(id)).toBe(true);
  });

  it('sort by creation time', () => {
    const early = newRecordId(Date.UTC(2026, 0, 1));
    const late = newRecordId(Date.UTC(2026, 11, 23));
    expect(early < late).toBe(true);
  });

  it('reject old auto-increment IDs', () => {
    expect(isRecordId('5')).toBe(false);
    expect(isRecordId(5)).toBe(false);
    expect(isRecordId('550e8400-e29b-41d4-a716-446655440000')).toBe(false); // v4, not v7
  });
});
