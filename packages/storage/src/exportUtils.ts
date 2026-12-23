import { Contact, AuditRecord } from './db';
import { downloadCsv } from './csv';

export function exportPipelineToCSV(contacts: Contact[]) {
  const headers = [
    'Account Number',
    'Customer Name',
    'Company',
    'CRN',
    'Email',
    'Phone',
    'Lifecycle Stage',
    'Account Manager',
    'Billing Address',
    'Shipping Address',
    'Internal Notes',
    'Last Updated'
  ];

  const rows = contacts.map(c => [
    c.accountNumber,
    c.name,
    c.company || '',
    c.crn || '',
    c.email,
    c.phone || '',
    c.stage,
    c.accountManager || '',
    c.billingAddress || '',
    c.shippingAddress || '',
    c.internalNotes || '',
    c.updatedAt
  ]);

  downloadCsv([headers, ...rows], `biscuit_crm_pipeline_${new Date().toISOString().slice(0, 10)}.csv`);
}

export function exportAuditLogsToCSV(logs: AuditRecord[]) {
  const headers = [
    'Timestamp',
    'Actor',
    'Action Type',
    'Entity Reference',
    'Audit Description / Details'
  ];

  const rows = logs.map(l => [
    l.timestamp,
    l.actor,
    l.action,
    l.entityId,
    l.details
  ]);

  downloadCsv([headers, ...rows], `biscuit_crm_audit_trail_${new Date().toISOString().slice(0, 10)}.csv`);
}
