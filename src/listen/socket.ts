export const OPEN = 1;

/**
 * How long a new connection may stay silent before it counts as failed. A browser can leave a socket
 * "connecting" with no event at all: iOS after the app returns from the background (WebKit bug 308073).
 */
export const OPEN_TIMEOUT_MS = 10_000;

/** The part of WebSocket the engines use, so tests can pass a fake. */
export interface SocketLike {
  readyState: number;
  binaryType: string;
  send(data: string | ArrayBufferView): void;
  close(code?: number): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

/** Closes a socket that was given up on; whatever it still does goes unheard. */
export function abandon(socket: SocketLike): void {
  socket.onopen = null;
  socket.onmessage = null;
  socket.onclose = null;
  socket.close();
}
