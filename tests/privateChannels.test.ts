import { describe, expect, it } from 'vitest';
import { newSyncState, SyncEngine } from '../packages/storage/src/sync/engine';
import { MemoryCloud, MemoryLogStore } from '../packages/storage/src/sync/memoryStore';
import { CHAT_GRANT, CHAT_KEY, Computer, followPrivate, keyCode, makeChatKey, Member, newRoom, openWith, PrivateRoom, sealFor, Team, withMember, withoutMember } from '../packages/storage/src/sync/privateChannels';
import { conflictsFor } from '../packages/storage/src/sync/tableBridge';

const mail = (n: string) => `${n}@firm.test`;
const same = (a: { id: string }, b: { id: string }) => a.id === b.id;
async function computer(cloud: MemoryCloud, name: string, pc = `${name}-pc`, account = mail(name)) {
  const d = {
    engine: new SyncEngine(new MemoryLogStore(cloud, account), newSyncState(pc, account)), key: await makeChatKey(), rooms: [] as PrivateRoom[], checked: new Set<string>(), team: { account: '', computers: [] } as Team,
    async sync() {
      await d.engine.sync('co');
      const r = await followPrivate(d.engine, 'co', { me: { id: name, name }, key: d.key, rooms: d.rooms, checked: d.checked, same, writes: true });
      d.rooms = r.rooms; d.team = r.team;
      if (r.changed) await d.engine.push();
    },
  };
  return d;
}
const member = (n: string): Member => ({ id: n, name: n, account: mail(n) });
const everything = (cloud: MemoryCloud) => JSON.stringify([...(cloud as any).spaces.get('co').files.values()]);
async function office(...names: string[]) {
  const cloud = new MemoryCloud();
  cloud.createSpace('co', 'Company', Object.fromEntries([...names, 'eve'].map((n) => [mail(n), 'write' as const])));
  const all = await Promise.all(names.map((n) => computer(cloud, n)));
  const settle = async (...more: any[]) => { for (let i = 0; i < 3; i++) for (const d of [...all, ...more]) await d.sync(); };
  await settle();
  return { cloud, all, settle };
}
const msg = { id: 'm1', channelId: '' };

describe('private channels', () => {
  it('open for the people in them, and nobody else who can open the folder', async () => {
    const { cloud, all: [mia, sam, zed], settle } = await office('mia', 'sam', 'zed');
    mia.rooms.push(newRoom(mia.team.account, 'private', 'Redundancy plans', [member('mia'), member('sam')]));
    await settle();
    expect(sam.rooms.map((r) => [r.name, r.owner, r.members.length])).toEqual([['Redundancy plans', mail('mia'), 2]]);
    expect(zed.rooms).toEqual([]);
    const m = { ...msg, channelId: sam.rooms[0].channelId }, sealed = await sealFor(sam.rooms[0], 'message', m, { text: 'Not Zed' });
    expect(await openWith(mia.rooms[0], 'message', { ...m, ...sealed })).toEqual({ text: 'Not Zed' });
    // Copied onto another message, or into another place, it doesn't open.
    expect(await openWith(mia.rooms[0], 'message', { ...m, id: 'm2', ...sealed })).toBeNull();
    expect(await openWith(mia.rooms[0], 'reaction', { ...m, ...sealed })).toBeNull();
    // What's in the folder says a channel exists, never its name or its keys.
    const files = everything(cloud);
    expect(files).toContain(CHAT_GRANT);
    for (const secret of ['Redundancy', ...Object.values(mia.rooms[0].keys)]) expect(files).not.toContain(secret);
  });

  it('a new computer on the same account gets in by itself, and settles down', async () => {
    const { cloud, all: [mia, sam], settle } = await office('mia', 'sam');
    mia.rooms.push(newRoom(mia.team.account, 'private', 'P', [member('mia'), member('sam')]));
    await settle();
    const phone = await computer(cloud, 'sam', 'sam-phone'), home = await computer(cloud, 'mia', 'mia-home');
    await settle(phone, home);
    expect([phone.rooms[0].keys, home.rooms[0].keys]).toEqual([mia.rooms[0].keys, mia.rooms[0].keys]);
    const files = everything(cloud).length;
    await settle(phone, home);
    expect(everything(cloud).length).toBe(files); // nothing more to say
    // The owner's other computer can change who's in it.
    home.rooms[0] = withoutMember(home.rooms[0], (m) => m.id === 'sam');
    await settle(phone, home);
    expect([sam.rooms[0].removed, phone.rooms[0].removed, mia.rooms[0].members.length]).toEqual([true, true, 1]);
  });

  it('someone added can read what was said before; someone taken out can’t read what’s said after', async () => {
    const { all: [mia, sam, zed], settle } = await office('mia', 'sam', 'zed');
    mia.rooms.push(newRoom(mia.team.account, 'private', 'P', [member('mia'), member('sam')]));
    await settle();
    const m = { ...msg, channelId: mia.rooms[0].channelId }, old = await sealFor(mia.rooms[0], 'message', m, 'before');
    mia.rooms[0] = withMember(mia.rooms[0], member('zed'));
    await settle();
    expect(await openWith(zed.rooms[0], 'message', { ...m, ...old })).toBe('before');
    mia.rooms[0] = withoutMember(mia.rooms[0], (x) => x.id === 'sam');
    await settle();
    const after = await sealFor(mia.rooms[0], 'message', m, 'after');
    expect(await openWith(zed.rooms[0], 'message', { ...m, ...after })).toBe('after');
    expect(await openWith(sam.rooms[0], 'message', { ...m, ...after })).toBeNull();
    expect(sam.rooms[0].removed).toBe(true);
    mia.rooms[0] = withMember(mia.rooms[0], member('sam'));
    await settle();
    expect([sam.rooms[0].removed, await openWith(sam.rooms[0], 'message', { ...m, ...after })]).toEqual([undefined, 'after']);
  });

  it('claiming to be someone doesn’t get you their channels', async () => {
    const { cloud, all: [mia], settle } = await office('mia', 'sam');
    const eve = await computer(cloud, 'sam', 'eve-pc', mail('eve')); // says it's Sam's
    mia.rooms.push(newRoom(mia.team.account, 'private', 'P', [member('mia'), member('sam')]));
    await settle(eve);
    expect(eve.rooms).toEqual([]);
    expect(mia.team.computers.find((c) => c.account === mail('eve'))!.person.name).toBe('sam');
  });

  it('nobody can slip a key of their own into somebody else’s channel, or push one out of it', async () => {
    const { cloud, all: [mia, sam], settle } = await office('mia', 'sam');
    const eve = await computer(cloud, 'eve');
    mia.rooms.push(newRoom(mia.team.account, 'private', 'Real', [member('mia'), member('sam')]));
    await settle(eve);
    const real = structuredClone(sam.rooms[0]);
    // Eve writes over Sam's grant with one for a key she knows, claiming a later change.
    const fake = { ...newRoom(mail('eve'), 'private', 'Fake', [member('eve'), member('sam')]), channelId: real.channelId, epoch: 99 };
    eve.rooms = [{ ...fake, id: `${mail('eve')}|${real.channelId}` }];
    await eve.sync(); await eve.sync();
    await sam.sync(); // before Mia's computer has a chance to put it right
    expect(sam.rooms).toHaveLength(2);
    expect(sam.rooms.find((r) => r.id === real.id)).toEqual(real);
    expect(sam.rooms.find((r) => r.id !== real.id)).toMatchObject({ name: 'Fake', owner: mail('eve') }); // shown as Eve's
    await settle(eve);
    expect(sam.rooms.find((r) => r.id === real.id)).toEqual(real);
  });

  it('a genuine grant passed on by someone else doesn’t make the channel theirs', async () => {
    const { cloud, all: [mia, sam], settle } = await office('mia', 'sam');
    const eve = await computer(cloud, 'eve');
    mia.rooms.push(newRoom(mia.team.account, 'private', 'Real', [member('mia'), member('sam')]));
    await settle(eve);
    const g = eve.engine.list(CHAT_GRANT).find((r) => (r.data as any).to === sam.key.fp)!;
    eve.engine.put('co', CHAT_GRANT, g.id, g.data);
    await eve.engine.push();
    sam.rooms = []; // as on a browser that hasn't opened it yet
    await sam.sync();
    expect(sam.rooms).toEqual([]);
    await settle(eve);
    expect(sam.rooms.map((r) => r.owner)).toEqual([mail('mia')]);
  });

  it('a key written over by someone else is put back', async () => {
    const { cloud, all: [mia, sam], settle } = await office('mia', 'sam');
    const eve = await computer(cloud, 'eve');
    await settle(eve);
    eve.engine.put('co', CHAT_KEY, `chatkey-${sam.key.fp}`, { person: { id: 'sam', name: 'sam' }, x: eve.key.jwk.x, y: eve.key.jwk.y });
    await eve.engine.push(); await settle();
    const c = mia.team.computers.find((x) => x.fp === sam.key.fp)!;
    expect([c.account, c.jwk.x]).toEqual([mail('sam'), sam.key.jwk.x]);
  });

  it('where the storage has no accounts, a code has to be checked first', async () => {
    const cloud = new MemoryCloud();
    cloud.createSpace('co', 'Company', { 'key:mia': 'write', 'key:sam': 'write' });
    const mia = await computer(cloud, 'mia', 'mia-pc', 'key:mia'), sam = await computer(cloud, 'sam', 'sam-pc', 'key:sam');
    const settle = async () => { for (let i = 0; i < 3; i++) { await mia.sync(); await sam.sync(); } };
    await settle();
    mia.rooms.push(newRoom(mia.team.account, 'direct', '', [{ id: 'mia', name: 'mia' }, { id: 'sam', name: 'sam' }]));
    await settle();
    expect(sam.rooms).toEqual([]);
    const c = mia.team.computers.find((x: Computer) => x.person.id === 'sam')!;
    expect([c.code, /^\d{5}( \d{5}){3}$/.test(c.code)]).toEqual([keyCode(sam.key.fp), true]);
    mia.checked.add(c.fp);
    await settle();
    expect(sam.rooms).toHaveLength(1);
  });

  it('two of the owner’s computers changing it at once never asks anyone to choose', async () => {
    const { cloud, all: [mia, sam], settle } = await office('mia', 'sam');
    const home = await computer(cloud, 'mia', 'mia-home');
    mia.rooms.push(newRoom(mia.team.account, 'private', 'P', [member('mia'), member('sam')]));
    await settle(home);
    mia.rooms[0] = withMember(mia.rooms[0], member('zed')); home.rooms[0] = withMember(home.rooms[0], member('ann'));
    await settle(home);
    expect(conflictsFor(sam.engine, 'co').every((c) => c.entityType === CHAT_GRANT)).toBe(true); // which team sync leaves out
    const m = { ...msg, channelId: sam.rooms[0].channelId };
    expect(await openWith(mia.rooms[0], 'message', { ...m, ...(await sealFor(sam.rooms[0], 'message', m, 'hi')) })).toBe('hi');
  });
});
