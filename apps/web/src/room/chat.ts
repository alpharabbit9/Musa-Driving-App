/**
 * Chat travels over LiveKit's data channel in LiveKit's own chat format, the same as the app
 * (room_model.dart). Only people in the room see a message; nothing is stored.
 */
export const CHAT_TOPIC = 'lk-chat-topic';
export const CHAT_MAX = 500;

export interface ChatMessage {
  id: string;
  senderIdentity: string;
  senderName: string;
  text: string;
  sentAt: number;
  mine: boolean;
}

export function encodeChat(message: {
  id: string;
  text: string;
  sentAt: number;
}): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    JSON.stringify({ id: message.id, timestamp: message.sentAt, message: message.text }),
  );
}

/** Reads a chat packet; null when it isn't one, or is empty. Over-long text is cut. */
export function decodeChat(
  data: Uint8Array,
  sender: { identity: string; name: string },
  receivedAt = Date.now(),
): ChatMessage | null {
  let packet: unknown;
  try {
    packet = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch {
    return null;
  }
  if (typeof packet !== 'object' || packet === null) return null;
  const { id, timestamp, message } = packet as Record<string, unknown>;
  if (typeof message !== 'string') return null;
  const text = message.trim().slice(0, CHAT_MAX);
  if (text === '') return null;
  return {
    id: typeof id === 'string' && id !== '' ? id : `${sender.identity}-${receivedAt}`,
    senderIdentity: sender.identity,
    senderName: sender.name,
    text,
    sentAt: typeof timestamp === 'number' ? timestamp : receivedAt,
    mine: false,
  };
}
