import { describe, expect, it } from 'vitest';
import { customerProblems, plainPhone, sameCustomers, tidyCustomer } from '../packages/storage/src/customerChecks';

describe('checking a new customer', () => {
  it('refuses a blank name, half an email address and words for a phone number', () => {
    expect(customerProblems({ name: '   ' })).toEqual(['Add a contact name.']);
    expect(customerProblems({ name: 'A', email: 'x@y' })).toHaveLength(1);
    expect(customerProblems({ name: 'A', phone: 'hello' })).toHaveLength(1);
    expect(customerProblems({ name: 'A', phone: '12' })).toHaveLength(1);
  });
  it('accepts the ways people write real details', () => {
    for (const phone of ['', '01632 960300', '+44 (0)1632 960300', '(01632) 960-300', '+1 202-555-0143', '01632 960300 ext 12', '01632960300 x4']) expect(customerProblems({ name: 'A', email: ' a@b.co.uk ', phone })).toEqual([]);
    expect(new Set(['01632 960300', '+44 (0)1632 960300', '0044 1632 960300', '01632960300 ext. 9'].map(plainPhone)).size).toBe(1);
    expect(tidyCustomer({ name: '  Jo   Ann ', email: ' a@b.test ' })).toMatchObject({ name: 'Jo Ann', email: 'a@b.test' });
  });
  it('spots someone who is already here', () => {
    const jo = { id: 1, name: 'Jo Bell', company: 'Bell Ltd', email: 'jo@bell.test', phone: '01632 960300' };
    const why = (c: any, list: any[] = [jo]) => sameCustomers(c, list).map((m) => m.why);
    expect(why({ name: 'Someone', email: 'JO@bell.test' })).toEqual(['same email']);
    expect(why({ name: 'jo bell', company: 'BELL ltd' })).toEqual(['same name and business']);
    expect(why({ name: 'Jo Bell', phone: '+44 1632 960300' })).toEqual(['same name and phone number']);
    expect(why({ name: 'Jo' }, [{ name: 'jo' }])).toEqual(['same name']);
  });
  it('leaves colleagues, namesakes and deleted customers alone', () => {
    const jo = { name: 'Jo Bell', company: 'Bell Ltd', email: 'jo@bell.test', phone: '01632 960300' };
    expect(sameCustomers({ name: 'Al Bell', company: 'Bell Ltd', email: 'al@bell.test', phone: '01632 960300' }, [jo])).toEqual([]);
    expect(sameCustomers({ name: 'Jo Bell', company: 'Other Ltd', email: 'jo@other.test' }, [jo])).toEqual([]);
    expect(sameCustomers({ name: 'New', email: '' }, [{ name: 'Old', email: '' }])).toEqual([]);
    expect(sameCustomers(jo, [{ ...jo, isDeleted: true }])).toEqual([]);
  });
});
