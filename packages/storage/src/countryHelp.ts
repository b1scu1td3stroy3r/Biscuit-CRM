// packages/storage/src/countryHelp.ts
//
// Who to tell about a scam, and which numbers a sales call can't go to, in each
// country. Checked on 1 January 2027 on each body's own site: crtc.gc.ca,
// scamwatch.gov.au, acma.gov.au, police.govt.nz, dia.govt.nz and privacy.org.nz.
// Somewhere that isn't here gets words that are true anywhere.

import { country, Where } from './country';

export interface Link { text: string; url?: string; then?: string }
export interface Help {
  /** How to reach the bank quickly. */
  bank: string;
  /** Who takes reports of fraud. */
  report: Link[];
  /** Scam emails and texts. */
  messages?: Link[];
  /** Who to tell if people's details got out, and how soon. */
  privacy: Link;
  danger?: string;
  /** What numbers have to be checked against before a sales call. */
  calls: { rule: string; list: string; url?: string };
}

const CARD = 'the number on your card';
const HELP: Partial<Record<Where, Help>> = {
  GB: {
    bank: `159 or ${CARD}`,
    report: [{ text: 'Report Fraud', url: 'https://www.reportfraud.police.uk/reporting-a-fraud/', then: ' or 0300 123 2040, in England, Wales and Northern Ireland.' }, { text: 'In Scotland, Police Scotland on 101.' }],
    messages: [{ text: 'Forward scam emails to report@phishing.gov.uk.' }, { text: 'Forward scam texts to 7726, free.' }],
    privacy: { text: 'the ICO', url: 'https://ico.org.uk/for-organisations/report-a-breach/', then: 'The limit is 72 hours from finding out.' },
    danger: '999',
    calls: { rule: 'Before a sales call, UK law says to check the number against the', list: 'TPS and Corporate TPS', url: 'https://www.tpsonline.org.uk' },
  },
  CA: {
    bank: CARD,
    report: [{ text: 'Canadian Anti-Fraud Centre', url: 'https://www.antifraudcentre-centreantifraude.ca', then: ' or 1-888-495-8501.' }, { text: 'Tell your local police too, above all if you lost money.' }],
    privacy: { text: 'the Privacy Commissioner', url: 'https://www.priv.gc.ca', then: 'Do it as soon as you can. Some provinces have their own.' },
    danger: '911',
    calls: { rule: 'Before a sales call, check the number against Canada’s', list: 'National Do Not Call List', url: 'https://lnnte-dncl.gc.ca' },
  },
  AU: {
    bank: CARD,
    report: [{ text: 'Scamwatch', url: 'https://www.scamwatch.gov.au/report-a-scam', then: ', for any scam.' }, { text: 'ReportCyber', url: 'https://www.cyber.gov.au', then: ', for a police report if you lost money or were hacked.' }],
    privacy: { text: 'the Information Commissioner (OAIC)', url: 'https://www.oaic.gov.au', then: 'Do it as soon as you can.' },
    danger: '000',
    calls: { rule: 'Before a sales call, check the number against Australia’s', list: 'Do Not Call Register', url: 'https://www.donotcall.gov.au' },
  },
  NZ: {
    bank: CARD,
    report: [{ text: 'Police', url: 'https://www.police.govt.nz/use-105/fraud-scam-cyber', then: ' online or on 105, if you lost money.' }, { text: 'Netsafe', url: 'https://netsafe.org.nz', then: ' or 0508 638 723, for anything else.' }],
    messages: [{ text: 'Forward scam texts to 7726, free.' }],
    privacy: { text: 'the Privacy Commissioner', url: 'https://www.privacy.org.nz', then: 'They expect to hear within 72 hours.' },
    danger: '111',
    calls: { rule: 'Before a sales call, check the number against New Zealand’s', list: 'Do Not Call list', url: 'https://dnc.org.nz' },
  },
};
const ANYWHERE: Help = {
  bank: CARD,
  report: [{ text: 'Tell your police, or whoever takes reports of fraud in your country.' }],
  privacy: { text: 'your data protection regulator', then: 'Many countries give you 72 hours or less.' },
  calls: { rule: 'Before a sales call, check the number against your country’s', list: 'do-not-call list, if it has one' },
};

export const helpHere = (where: Where = country()): Help => HELP[where] ?? ANYWHERE;
