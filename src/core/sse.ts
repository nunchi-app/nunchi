/**
 * Incremental parser for OpenAI-style chat completion streams (`text/event-stream`).
 * Feed it decoded text in arbitrary chunks; it returns the events found in every
 * complete line and buffers the partial tail.
 */
export type SseEvent =
  | { type: 'delta'; text: string }
  | { type: 'finish'; reason: string }
  | { type: 'error'; message: string }
  | { type: 'done' };

export interface SseParser {
  push(chunk: string): SseEvent[];
  /** Parses whatever is left in the buffer once the stream has ended. */
  flush(): SseEvent[];
  readonly done: boolean;
}

export function createSseParser(): SseParser {
  let buffer = '';
  let done = false;

  const parseLines = (lines: string[]): SseEvent[] =>
    lines.flatMap((line) => {
      if (done) return [];
      const events = parseLine(line.trim());
      if (events.some((e) => e.type === 'done')) done = true;
      return events;
    });

  return {
    push(chunk) {
      const lines = (buffer + chunk).split(/\r?\n/);
      buffer = lines.pop() ?? '';
      return parseLines(lines);
    },
    flush() {
      const rest = buffer;
      buffer = '';
      return parseLines([rest]);
    },
    get done() {
      return done;
    },
  };
}

function parseLine(line: string): SseEvent[] {
  if (!line.startsWith('data:')) return [];
  const payload = line.slice('data:'.length).trim();
  if (payload === '[DONE]') return [{ type: 'done' }];
  try {
    return eventsFrom(JSON.parse(payload));
  } catch {
    return []; // a malformed line is dropped; the rest of the stream still renders
  }
}

interface Choice {
  delta?: { content?: unknown };
  finish_reason?: unknown;
}

function eventsFrom(json: unknown): SseEvent[] {
  const data = json as { error?: { message?: unknown }; choices?: Choice[] } | null;
  if (data?.error) return [{ type: 'error', message: String(data.error.message ?? 'stream error') }];
  return choiceEvents(data?.choices?.[0]);
}

function choiceEvents(choice: Choice | undefined): SseEvent[] {
  const content = choice?.delta?.content;
  const finish = choice?.finish_reason;
  const events: SseEvent[] = [];
  if (typeof content === 'string' && content.length > 0) events.push({ type: 'delta', text: content });
  if (typeof finish === 'string') events.push({ type: 'finish', reason: finish });
  return events;
}
