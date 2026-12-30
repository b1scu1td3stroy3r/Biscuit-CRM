// Biscuit members' area: Cloudflare Worker entry point.
// All the logic, and its tests, live in packages/storage/src: members.ts, membersStore.ts and memberCourse.ts.
import { handleMembersRequest, runCommand, type Command, type MembersDesk, type MembersEnv } from '../../../packages/storage/src/members';
import { MemberStore, ShelfStore } from '../../../packages/storage/src/membersStore';
import { InboxStore, type PortalStorage } from '../../../packages/storage/src/portalStore';

interface Namespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
  jurisdiction(place: 'eu'): Namespace;
}
interface Env extends MembersEnv { MEMBER: Namespace }

/** One member, the courses, or the inbox. Each has its own storage, and nothing here can reach another's. */
export class Member {
  private desk: MembersDesk;
  constructor(state: { storage: PortalStorage }) { this.desk = { member: new MemberStore(state.storage), shelf: new ShelfStore(state.storage), inbox: new InboxStore(state.storage) }; }
  /** Only the Worker below can call this. Nothing a visitor sends is passed on as it is. */
  async fetch(request: Request): Promise<Response> { return Response.json((await runCommand((await request.json()) as Command, this.desk)) ?? null); }
  async alarm(): Promise<void> { await this.desk.member.sweep(); await this.desk.inbox.sweep(); }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    // Kept in the EU. Wrangler's local runtime can't do that, so a copy on your own computer doesn't try.
    const place = new URL(request.url).hostname === 'localhost' ? env.MEMBER : env.MEMBER.jurisdiction('eu');
    return handleMembersRequest(request, env, async (object, command) => {
      const r = await place.get(place.idFromName(object)).fetch(new Request('https://member/', { method: 'POST', body: JSON.stringify(command) }));
      if (!r.ok) throw new Error('No answer');
      return r.json();
    });
  },
};
