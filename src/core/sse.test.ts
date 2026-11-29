import { describe, expect, it } from 'vitest';
import { createSseParser } from './sse';

const chunk = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
const delta = (content: string) => chunk({ delta: { content } });

describe('createSseParser', () => {
  it('emits delta events from complete lines in one chunk', () => {
    const parser = createSseParser();
    expect(parser.push(delta('안녕') + delta('하세요'))).toEqual([
      { type: 'delta', text: '안녕' },
      { type: 'delta', text: '하세요' },
    ]);
  });

  it('reassembles an event split across chunks', () => {
    const parser = createSseParser();
    const raw = delta('Merhaba');
    expect(parser.push(raw.slice(0, 15))).toEqual([]);
    expect(parser.push(raw.slice(15))).toEqual([{ type: 'delta', text: 'Merhaba' }]);
  });

  it('ignores comment and keep-alive lines', () => {
    const parser = createSseParser();
    expect(parser.push(': keep-alive\n\n' + delta('hi'))).toEqual([{ type: 'delta', text: 'hi' }]);
  });

  it('emits done at [DONE] and nothing after it', () => {
    const parser = createSseParser();
    expect(parser.push(delta('a') + 'data: [DONE]\n\n' + delta('b'))).toEqual([
      { type: 'delta', text: 'a' },
      { type: 'done' },
    ]);
    expect(parser.done).toBe(true);
    expect(parser.push(delta('c'))).toEqual([]);
  });

  it('emits a finish event, after the final delta in the same chunk', () => {
    const parser = createSseParser();
    expect(parser.push(chunk({ delta: { content: '.' }, finish_reason: 'stop' }))).toEqual([
      { type: 'delta', text: '.' },
      { type: 'finish', reason: 'stop' },
    ]);
  });

  it('emits an error event for an in-stream error payload', () => {
    const parser = createSseParser();
    const raw = `data: ${JSON.stringify({ error: { message: 'overloaded' } })}\n\n`;
    expect(parser.push(raw)).toEqual([{ type: 'error', message: 'overloaded' }]);
  });

  it('emits a finish event from a chunk that has no delta', () => {
    const parser = createSseParser();
    expect(parser.push(chunk({ finish_reason: 'stop' }))).toEqual([{ type: 'finish', reason: 'stop' }]);
  });

  it('names an in-stream error that came without a message', () => {
    const parser = createSseParser();
    expect(parser.push(`data: ${JSON.stringify({ error: { message: '' } })}\n\n`)).toEqual([
      { type: 'error', message: 'stream error' },
    ]);
  });

  it('skips malformed JSON lines without throwing', () => {
    const parser = createSseParser();
    expect(parser.push('data: {not json\n\n' + delta('ok'))).toEqual([{ type: 'delta', text: 'ok' }]);
  });

  it('handles CRLF line endings', () => {
    const parser = createSseParser();
    expect(parser.push(delta('x').replace(/\n/g, '\r\n'))).toEqual([{ type: 'delta', text: 'x' }]);
  });

  it('ignores deltas without text and a null finish_reason', () => {
    const parser = createSseParser();
    const roleOnly = chunk({ delta: { role: 'assistant' }, finish_reason: null });
    expect(parser.push(roleOnly + delta(''))).toEqual([]);
  });

  it('flush() parses a trailing line that had no newline', () => {
    const parser = createSseParser();
    expect(parser.push(delta('end').trimEnd())).toEqual([]);
    expect(parser.flush()).toEqual([{ type: 'delta', text: 'end' }]);
  });

  it('is not done before [DONE] arrives', () => {
    const parser = createSseParser();
    parser.push(delta('a'));
    expect(parser.done).toBe(false);
  });
});
