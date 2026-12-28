// packages/storage/src/googleTeamSync.ts
//
// Team sync through Google Drive needs the full Drive permission, which Google
// counts as restricted. biscuitcrm.app doesn't ask for it, so it's off unless a
// copy someone runs themselves turns it on (docs/sync-and-access.md).

export const googleTeamSyncOn = () => process.env.NEXT_PUBLIC_GOOGLE_TEAM_SYNC === 'true';

export const GOOGLE_TEAM_SYNC_OFF = 'Team sync through Google Drive is switched off for now, so nothing is being sent or received. Your records are safe on this device. You can use SharePoint or a shared folder instead: Tools → Team sync.';
