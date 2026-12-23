// Biscuit webhook relay: Cloudflare Worker entry point.
// All the logic, and its tests, live in packages/storage/src/edgeWorkerRelay.ts.
import { handleRelayRequest, type RelayEnv } from '../../../packages/storage/src/edgeWorkerRelay';

export default {
  fetch(request: Request, env: RelayEnv): Promise<Response> {
    return handleRelayRequest(request, env);
  },
};
