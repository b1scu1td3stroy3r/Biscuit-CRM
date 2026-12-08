// Some modules under test import the Dexie database, which is constructed at
// import time. Provide a fake IndexedDB so those imports work under Node.
import 'fake-indexeddb/auto';
