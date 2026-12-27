// packages/storage/src/callRecorder.ts
//
// Records a call in the browser: the microphone (your side) plus, if the
// person shares it, the computer's sound (the other side, when the call is on
// a softphone or Teams on this computer). Chrome and Edge offer "Share system
// audio" when you share a screen or tab; Biscuit asks for it and throws the
// video away. Without it, only your side is recorded, and the recorder says so.
//
// Saving goes to the business's own cloud: Google Drive (a "Biscuit Call
// Recordings" folder, drive.file access) or OneDrive (Biscuit's app folder),
// whichever is connected. Nothing goes to Biscuit's server.

export interface ActiveRecording {
  /** The sound itself, for writing the call down (callTranscriber.ts). */
  sound: { ctx: AudioContext; us: MediaStream; them?: MediaStream };
  /** False if it's only being listened to: nothing is kept, and stop() gives an empty file. */
  keepsAudio: boolean;
  /** True if the other side's audio (system or tab sound) is being captured. */
  bothSides: boolean;
  mimeType: string;
  startedAt: Date;
  stop(): Promise<Blob>;
  cancel(): void;
}

function pickMime(): string {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  return options.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) || '';
}

export function recordingSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
}

/**
 * Starts recording. `includeComputerSound` asks the browser to share system
 * or tab audio as well as the microphone. If the person declines or the
 * browser can't, recording carries on with the microphone only.
 */
export async function startCallRecording(includeComputerSound: boolean, keepAudio = true): Promise<ActiveRecording> {
  if (!recordingSupported()) throw new Error('This browser cannot record audio.');
  const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  let shared: MediaStream | null = null;
  if (includeComputerSound && navigator.mediaDevices.getDisplayMedia) {
    try {
      shared = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true } as DisplayMediaStreamOptions);
      shared.getVideoTracks().forEach((t) => t.stop());
      if (!shared.getAudioTracks().length) {
        shared.getTracks().forEach((t) => t.stop());
        shared = null;
      }
    } catch {
      shared = null;
    }
  }

  const ctx = new AudioContext();
  const out = ctx.createMediaStreamDestination();
  const them = shared ? new MediaStream(shared.getAudioTracks()) : undefined;
  if (them) {
    // You on the left and them on the right, so a recording can be told apart later.
    const merge = ctx.createChannelMerger(2), mono = () => { const g = ctx.createGain(); g.channelCount = 1; g.channelCountMode = 'explicit'; return g; };
    ctx.createMediaStreamSource(mic).connect(mono()).connect(merge, 0, 0);
    ctx.createMediaStreamSource(them).connect(mono()).connect(merge, 0, 1);
    merge.connect(out);
  } else ctx.createMediaStreamSource(mic).connect(out);

  const mimeType = pickMime();
  const recorder = new MediaRecorder(out.stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  if (keepAudio) recorder.start(1000);

  const release = () => {
    mic.getTracks().forEach((t) => t.stop());
    shared?.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => {});
  };

  return {
    sound: { ctx, us: mic, them },
    keepsAudio: keepAudio,
    bothSides: !!shared,
    mimeType: recorder.mimeType || mimeType || 'audio/webm',
    startedAt: new Date(),
    stop: () =>
      new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          release();
          resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' }));
        };
        if (recorder.state !== 'inactive') recorder.stop();
        else recorder.onstop?.(new Event('stop'));
      }),
    cancel: () => {
      recorder.ondataavailable = null;
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
  };
}

export function recordingFileName(contactName: string, startedAt: Date, mimeType: string): string {
  const ext = /ogg/.test(mimeType) ? 'ogg' : /mp4/.test(mimeType) ? 'm4a' : 'webm';
  const who = String(contactName || 'call').replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '_').slice(0, 40) || 'call';
  const stamp = startedAt.toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})(\d{4})$/, '$1_$2');
  return `Call_${who}_${stamp}.${ext}`;
}

export interface SavedRecording {
  provider: 'google' | 'microsoft';
  fileId: string;
  webUrl?: string;
  name: string;
}

const RECORDINGS_FOLDER = 'Biscuit Call Recordings';

/** Uploads to Google Drive with a resumable upload into Biscuit's recordings folder. */
export async function saveRecordingToGoogleDrive(token: string, blob: Blob, name: string, fetchImpl: typeof fetch = fetch): Promise<SavedRecording> {
  const auth = { Authorization: `Bearer ${token}` };
  const q = encodeURIComponent(`name='${RECORDINGS_FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const found = await fetchImpl(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&spaces=drive`, { headers: auth });
  if (!found.ok) throw new Error(`Google Drive refused the folder lookup (${found.status}).`);
  let folderId: string | undefined = (await found.json()).files?.[0]?.id;
  if (!folderId) {
    const made = await fetchImpl('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: RECORDINGS_FOLDER, mimeType: 'application/vnd.google-apps.folder' }),
    });
    if (!made.ok) throw new Error(`Google Drive refused to create the recordings folder (${made.status}).`);
    folderId = (await made.json()).id;
  }
  const start = await fetchImpl('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink', {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json', 'X-Upload-Content-Type': blob.type || 'audio/webm' },
    body: JSON.stringify({ name, parents: [folderId] }),
  });
  const location = start.headers.get('location');
  if (!start.ok || !location) throw new Error(`Google Drive refused the upload (${start.status}).`);
  const put = await fetchImpl(location, { method: 'PUT', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob });
  if (!put.ok) throw new Error(`Google Drive upload failed (${put.status}).`);
  const file = await put.json();
  return { provider: 'google', fileId: file.id, webUrl: file.webViewLink, name };
}

/** Uploads to OneDrive's app folder (Recordings/), in chunks so long calls fit. */
export async function saveRecordingToOneDrive(token: string, blob: Blob, name: string, fetchImpl: typeof fetch = fetch): Promise<SavedRecording> {
  const session = await fetchImpl(`https://graph.microsoft.com/v1.0/me/drive/special/approot:/Recordings/${encodeURIComponent(name)}:/createUploadSession`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } }),
  });
  if (!session.ok) throw new Error(`OneDrive refused the upload (${session.status}).`);
  const { uploadUrl } = await session.json();
  const CHUNK = 320 * 1024 * 10; // multiple of 320 KiB, as Graph requires
  let last: any = null;
  for (let offset = 0; offset < blob.size || (blob.size === 0 && offset === 0); offset += CHUNK) {
    const end = Math.min(offset + CHUNK, blob.size);
    const part = blob.slice(offset, end);
    const res = await fetchImpl(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Range': `bytes ${offset}-${Math.max(end - 1, 0)}/${blob.size}` },
      body: part,
    });
    if (!res.ok && res.status !== 202) throw new Error(`OneDrive upload failed (${res.status}).`);
    last = await res.json().catch(() => null);
    if (blob.size === 0) break;
  }
  return { provider: 'microsoft', fileId: last?.id || '', webUrl: last?.webUrl, name };
}
