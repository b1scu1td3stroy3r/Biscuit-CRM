// lib/demoMode.ts
//
// Demo-only affordances (e.g. simulating an inbound phone call) must never
// appear in a real deployment — they are what make the product read as a "toy"
// rather than a business system. They render only when NEXT_PUBLIC_DEMO_MODE is
// explicitly set to 'true'; in production the flag is unset and these controls
// are hidden.
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';
