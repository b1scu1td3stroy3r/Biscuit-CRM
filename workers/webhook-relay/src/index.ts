// Biscuit webhook relay: Cloudflare Worker entry point.
// All the logic, and its tests, live in packages/storage/src/edgeWorkerRelay.ts
// and relayStore.ts.
import { handleRelayRequest, type RelayEnv } from '../../../packages/storage/src/edgeWorkerRelay';
import { RelayStore, type ObjectStorage } from '../../../packages/storage/src/relayStore';

type Secrets = Omit<RelayEnv, 'RELAY_KV'>;
interface Env extends Secrets {
  RELAY: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
}

/** Holds the queue. There is one, so every request sees the same events. */
export class Relay {
  private store: RelayStore;
  constructor(state: { storage: ObjectStorage }, private env: Env) {
    this.store = new RelayStore(state.storage);
  }
  fetch(request: Request): Promise<Response> {
    const { SIGNING_SECRET, PULL_TOKEN, STORAGE_KEY, INBOUND_TOKEN } = this.env;
    return handleRelayRequest(request, { SIGNING_SECRET, PULL_TOKEN, STORAGE_KEY, INBOUND_TOKEN, RELAY_KV: this.store });
  }
  alarm(): Promise<void> {
    return this.store.sweep();
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return env.RELAY.get(env.RELAY.idFromName('relay')).fetch(request);
  },
};
