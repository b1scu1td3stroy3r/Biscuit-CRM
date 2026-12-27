// Biscuit customer portal: Cloudflare Worker entry point.
// All the logic, and its tests, live in packages/storage/src: portal.ts, portalStore.ts and portalKeys.ts.
import { handleCustomerRequest, handlePortalRequest, type PortalDesk, type PortalEnv } from '../../../packages/storage/src/portal';
import { InboxStore, PortalStore, type PortalStorage } from '../../../packages/storage/src/portalStore';

interface Namespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
  jurisdiction(place: 'eu'): Namespace;
}
interface Env extends PortalEnv { CUSTOMER: Namespace }

/** One customer, or the inbox. Each has its own storage, and nothing here can reach another's. */
export class Customer {
  private desk: PortalDesk;
  constructor(state: { storage: PortalStorage }, env: Env) { this.desk = { store: new PortalStore(state.storage), inbox: new InboxStore(state.storage), token: env.PUBLISH_TOKEN }; }
  fetch(request: Request): Promise<Response> { return handleCustomerRequest(request, this.desk); }
  async alarm(): Promise<void> { await this.desk.store.sweep(); await this.desk.inbox.sweep(); }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handlePortalRequest(request, env, (customer, r) => {
      // Kept in the EU. Wrangler's local runtime can't do that, so a copy on your own computer doesn't try.
      const place = new URL(r.url).hostname === 'localhost' ? env.CUSTOMER : env.CUSTOMER.jurisdiction('eu');
      return place.get(place.idFromName(customer)).fetch(r);
    });
  },
};
