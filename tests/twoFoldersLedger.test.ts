// Every test of the shared books, again, with the books in a folder of their own.
import { vi } from 'vitest';

vi.stubEnv('TWO_FOLDERS', '1');
await import('./sharedLedger.test');
