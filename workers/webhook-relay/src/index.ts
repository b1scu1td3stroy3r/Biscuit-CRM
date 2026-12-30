// Biscuit webhook relay: Cloudflare Worker entry point.
// All the logic, and its tests, live in packages/storage/src: edgeWorkerRelay.ts,
// formRelay.ts, funnelRelay.ts, chatRelay.ts, bookingRelay.ts,
// surveyRelay.ts, helpRelay.ts, happeningRelay.ts, teamRelay.ts, apiRelay.ts, phoneRelay.ts and relayStore.ts.
import { handleApiRequest } from '../../../packages/storage/src/apiRelay';
import { handleBookingRequest } from '../../../packages/storage/src/bookingRelay';
import { ChatDesk, type ChatSocket } from '../../../packages/storage/src/chatRelay';
import { handleRelayRequest } from '../../../packages/storage/src/edgeWorkerRelay';
import { handleFormRequest } from '../../../packages/storage/src/formRelay';
import { handleFunnelRequest } from '../../../packages/storage/src/funnelRelay';
import { handleHappeningRequest } from '../../../packages/storage/src/happeningRelay';
import { handleHelpRequest } from '../../../packages/storage/src/helpRelay';
import { handleOutRequest } from '../../../packages/storage/src/outRelay';
import { handleSubscriptionRequest } from '../../../packages/storage/src/subscriptionRelay';
import { handleSurveyRequest } from '../../../packages/storage/src/surveyRelay';
import { handlePhoneRequest } from '../../../packages/storage/src/phoneRelay';
import { isTeam, TeamDesk, type TeamEnv } from '../../../packages/storage/src/teamRelay';
import { RelayStore, type ObjectStorage } from '../../../packages/storage/src/relayStore';

type Secrets = Omit<TeamEnv, 'RELAY_KV'> & { STRIPE_WEBHOOK_SECRET?: string; TWILIO_ACCOUNT_SID?: string; TWILIO_AUTH_TOKEN?: string };
interface Env extends Secrets {
  RELAY: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
}
interface State {
  storage: ObjectStorage;
  acceptWebSocket(ws: ChatSocket, tags: string[]): void;
  getWebSockets(tag: string): ChatSocket[];
  setWebSocketAutoResponse(pair: unknown): void;
  getWebSocketAutoResponseTimestamp(ws: ChatSocket): Date | null;
}
declare const WebSocketPair: new () => { 0: unknown; 1: ChatSocket };
declare const WebSocketRequestResponsePair: new (request: string, response: string) => unknown;

/** Holds the queue and the chats. There is one, so every request sees the same things. */
export class Relay {
  private store: RelayStore;
  private relay: Secrets & { RELAY_KV: RelayStore };
  private chat: ChatDesk;
  private team: TeamDesk;
  constructor(private state: State, { SIGNING_SECRET, PULL_TOKEN, STORAGE_KEY, INBOUND_TOKEN, TURN_KEY_ID, TURN_KEY_API_TOKEN, STRIPE_WEBHOOK_SECRET, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN }: Env) {
    this.store = new RelayStore(state.storage);
    this.relay = { SIGNING_SECRET, PULL_TOKEN, STORAGE_KEY, INBOUND_TOKEN, TURN_KEY_ID, TURN_KEY_API_TOKEN, STRIPE_WEBHOOK_SECRET, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, RELAY_KV: this.store };
    this.team = new TeamDesk(this.relay, { all: (tag) => state.getWebSockets(tag) });
    // Answered without waking this object, so a quiet connection costs nothing.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.chat = new ChatDesk(this.relay, {
      all: (tag) => state.getWebSockets(tag),
      lastPing: (ws) => state.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? null,
      wakeBy: async (ms) => {
        const due = await state.storage.getAlarm();
        if (due === null || due > ms) await state.storage.setAlarm(ms);
      },
    });
  }
  async fetch(request: Request): Promise<Response> {
    const chat = (await this.chat.handle(request)) || (await this.team.handle(request));
    if (chat instanceof Response) return chat;
    if (chat) {
      const { 0: theirs, 1: ours } = new WebSocketPair();
      ours.serializeAttachment(chat.who);
      this.state.acceptWebSocket(ours, [chat.tag]);
      if (!isTeam(chat.who)) await this.chat.joined(ours);
      return new Response(null, { status: 101, webSocket: theirs, headers: { 'Sec-WebSocket-Protocol': 'biscuit' } } as ResponseInit);
    }
    return (await handlePhoneRequest(request, this.relay)) || (await handleApiRequest(request, this.relay)) || (await handleBookingRequest(request, this.relay)) || (await handleFormRequest(request, this.relay)) || (await handleFunnelRequest(request, this.relay)) || (await handleSurveyRequest(request, this.relay)) || (await handleSubscriptionRequest(request, this.relay)) || (await handleHelpRequest(request, this.relay)) || (await handleHappeningRequest(request, this.relay)) || handleRelayRequest(request, this.relay);
  }
  async webSocketMessage(ws: ChatSocket, data: unknown): Promise<void> {
    return isTeam(ws.deserializeAttachment() as never) ? this.team.said(ws, data) : this.chat.said(ws, data);
  }
  async webSocketClose(ws: ChatSocket): Promise<void> {
    if (!isTeam(ws.deserializeAttachment() as never)) return this.chat.left(ws);
  }
  async webSocketError(ws: ChatSocket): Promise<void> {
    if (!isTeam(ws.deserializeAttachment() as never)) return this.chat.left(ws);
  }
  async alarm(): Promise<void> {
    await this.store.sweep(); // sets a daily alarm, which the chats may bring forward
    await this.chat.tick();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Webhooks out need nothing stored, and mustn't hold up the queue while another app answers.
    return (await handleOutRequest(request, env)) || env.RELAY.get(env.RELAY.idFromName('relay')).fetch(request);
  },
};
