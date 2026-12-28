// Some modules under test import the Dexie database, which is constructed at
// import time. Provide a fake IndexedDB so those imports work under Node.
import 'fake-indexeddb/auto';

// Most sync tests run against a simulated Google Drive. It's off by default: see tests/googleTeamSync.test.ts.
process.env.NEXT_PUBLIC_GOOGLE_TEAM_SYNC = 'true';
