import { describe, expect, it, vi } from 'vitest';
import { LiveTranslator, type LiveRequest } from './live-translator';
import type { Segment } from './types';

const seg = (key: string, text: string, over: Partial<Segment> = {}): Segment => ({
  key,
  speaker: 'S1:2',
  role: 'other',
  language: 'ko',
  text,
  final: false,
  ...over,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A translator whose requests the test settles by hand, one deferred per call. */
function setup(maxInFlight = 2) {
  const requests: LiveRequest[] = [];
  const pending: ReturnType<typeof deferred<string>>[] = [];
  const changes: string[] = [];
  const translate = vi.fn((request: LiveRequest) => {
    requests.push(request);
    const next = deferred<string>();
    pending.push(next);
    return next.promise;
  });
  const translator = new LiveTranslator({ translate, onChange: (key) => changes.push(key) }, maxInFlight);
  return {
    translator,
    translate,
    requests,
    changes,
    settle: (i: number, text: string) => pending[i]!.resolve(text),
    fail: (i: number) => pending[i]!.reject(new Error('boom')),
  };
}

describe('LiveTranslator requests', () => {
  it('keeps one request in flight per key', async () => {
    const { translator, translate } = setup();
    translator.update(seg('k', 'hello'));
    translator.update(seg('k', 'hello there'));
    translator.update(seg('k', 'hello there friend'));
    await flush();
    expect(translate).toHaveBeenCalledTimes(1);
    expect(translate.mock.calls[0]![0].segment.text).toBe('hello');
  });

  it('starts exactly one follow-up with the newest text after a burst', async () => {
    const { translator, translate, settle } = setup();
    translator.update(seg('k', 'one'));
    await flush();
    translator.update(seg('k', 'one two'));
    translator.update(seg('k', 'one two three'));
    translator.update(seg('k', 'one two three four'));
    expect(translate).toHaveBeenCalledTimes(1);

    settle(0, '하나');
    await flush();
    expect(translate).toHaveBeenCalledTimes(2);
    expect(translate.mock.calls[1]![0].segment.text).toBe('one two three four');
  });

  it('does not request again for one more character', async () => {
    const { translator, translate, settle } = setup();
    translator.update(seg('k', 'abcd'));
    await flush();
    settle(0, 'x');
    await flush();

    translator.update(seg('k', 'abcde'));
    await flush();
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it('requests again for one more word', async () => {
    const { translator, translate, settle } = setup();
    translator.update(seg('k', 'abcd'));
    await flush();
    settle(0, 'x');
    await flush();

    translator.update(seg('k', 'abcd e'));
    await flush();
    expect(translate).toHaveBeenCalledTimes(2);
    expect(translate.mock.calls[1]![0].segment.text).toBe('abcd e');
  });

  it('requests again for four more characters', async () => {
    const { translator, translate, settle } = setup();
    translator.update(seg('k', 'abcd'));
    await flush();
    settle(0, 'x');
    await flush();

    translator.update(seg('k', 'abcdefgh'));
    await flush();
    expect(translate).toHaveBeenCalledTimes(2);
    expect(translate.mock.calls[1]![0].segment.text).toBe('abcdefgh');
  });

  it('runs at most two requests and starts waiting keys in FIFO order', async () => {
    const { translator, translate, settle } = setup(2);
    translator.update(seg('a', 'one'));
    translator.update(seg('b', 'two'));
    translator.update(seg('c', 'three'));
    await flush();
    expect(translate.mock.calls.map(([request]) => request.key)).toEqual(['a', 'b']);

    settle(0, 'uno');
    await flush();
    expect(translate.mock.calls.map(([request]) => request.key)).toEqual(['a', 'b', 'c']);
    expect(translate.mock.calls[2]![0].segment.text).toBe('three');
  });
});

describe('LiveTranslator endings', () => {
  it('finish aborts, returns the last streamed text and language, and a late result changes nothing', async () => {
    const { translator, translate, changes, settle } = setup();
    translator.update(seg('k', '안녕', { language: 'ko' }));
    await flush();
    const request = translate.mock.calls[0]![0];
    request.onDelta('안');
    request.onDelta('안녕');
    expect(translator.translation('k')).toBe('안녕');

    expect(translator.finish('k')).toEqual({ text: '안녕', language: 'ko' });
    expect(request.signal.aborted).toBe(true);
    const before = changes.length;

    settle(0, '안녕하세요');
    await flush();
    expect(translator.translation('k')).toBeUndefined();
    expect(changes).toHaveLength(before);
  });

  it('drop aborts the key and ignores its late result', async () => {
    const { translator, translate, settle } = setup();
    translator.update(seg('k', '안녕'));
    await flush();
    translator.drop('k');
    expect(translate.mock.calls[0]![0].signal.aborted).toBe(true);

    settle(0, '안녕하세요');
    await flush();
    expect(translator.translation('k')).toBeUndefined();
  });

  it('clear aborts every request in flight', async () => {
    const { translator, translate } = setup();
    translator.update(seg('a', 'one'));
    translator.update(seg('b', 'two'));
    await flush();
    translator.clear();
    expect(translate.mock.calls.every(([request]) => request.signal.aborted)).toBe(true);
    expect([translator.translation('a'), translator.translation('b')]).toEqual([undefined, undefined]);
  });

  it('keeps the previous translation and frees the slot when a request fails', async () => {
    const { translator, translate, settle, fail } = setup(1);
    translator.update(seg('a', 'one'));
    await flush();
    settle(0, 'uno');
    await flush();
    expect(translator.translation('a')).toBe('uno');

    translator.update(seg('a', 'one two'));
    await flush();
    expect(translate).toHaveBeenCalledTimes(2);

    translator.update(seg('b', 'other')); // waits: the only slot is busy
    await flush();
    expect(translate).toHaveBeenCalledTimes(2);

    fail(1);
    await flush();
    expect(translator.translation('a')).toBe('uno');
    expect(translate).toHaveBeenCalledTimes(3);
    expect(translate.mock.calls[2]![0].key).toBe('b');
  });
});

describe('LiveTranslator empty text', () => {
  it('never shows empty text, streamed or final, and keeps the previous translation', async () => {
    const { translator, requests, changes, settle } = setup();
    translator.update(seg('k', 'one'));
    await flush();
    requests[0]!.onDelta('');
    settle(0, '');
    await flush();
    expect(translator.translation('k')).toBeUndefined();
    expect(changes).toEqual([]);

    translator.update(seg('k', 'one two'));
    await flush();
    settle(1, 'One two.');
    await flush();
    translator.update(seg('k', 'one two three'));
    await flush();
    requests[2]!.onDelta('');
    expect(translator.translation('k')).toBe('One two.');
  });
});
