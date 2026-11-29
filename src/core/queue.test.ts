import { describe, expect, it, vi } from 'vitest';
import { createSerialQueue } from './queue';

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('createSerialQueue', () => {
  it('runs one job at a time, in order', async () => {
    const jobs = new Map<string, ReturnType<typeof deferred>>();
    const started: string[] = [];
    const queue = createSerialQueue((id) => {
      started.push(id);
      const d = deferred();
      jobs.set(id, d);
      return d.promise;
    });

    queue.enqueue('1');
    queue.enqueue('2');
    await flush();
    expect(started).toEqual(['1']);

    jobs.get('1')!.resolve();
    await flush();
    expect(started).toEqual(['1', '2']);
  });

  it('ignores an id that is already queued or running', async () => {
    const worker = vi.fn(() => new Promise<void>(() => {}));
    const queue = createSerialQueue(worker);
    queue.enqueue('1');
    queue.enqueue('2');
    queue.enqueue('1');
    queue.enqueue('2');
    await flush();
    expect(worker).toHaveBeenCalledTimes(1);
    expect(queue.has('2')).toBe(true);
  });

  it('tells a job that is waiting apart from the one running', async () => {
    const queue = createSerialQueue(() => new Promise<void>(() => {}));
    queue.enqueue('1');
    queue.enqueue('2');
    await flush();
    expect([queue.isWaiting('1'), queue.isWaiting('2'), queue.isWaiting('3')]).toEqual([false, true, false]);
  });

  it('keeps going after a job fails, and still reports the failure', async () => {
    const started: string[] = [];
    const reported: unknown[] = [];
    const queue = createSerialQueue(
      (id) => {
        started.push(id);
        return id === '1' ? Promise.reject(new Error('boom')) : Promise.resolve();
      },
      (err) => reported.push(err),
    );
    queue.enqueue('1');
    queue.enqueue('2');
    await flush();
    expect(started).toEqual(['1', '2']);
    expect(reported).toEqual([new Error('boom')]);
  });

  it('clear() aborts the running job and drops the queued ones', async () => {
    const signals: AbortSignal[] = [];
    const started: string[] = [];
    const queue = createSerialQueue((id, signal) => {
      started.push(id);
      signals.push(signal);
      return new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
    });
    queue.enqueue('1');
    queue.enqueue('2');
    await flush();

    queue.clear();
    await flush();

    expect(signals[0]!.aborted).toBe(true);
    expect(started).toEqual(['1']);
    expect(queue.has('2')).toBe(false);
  });

  it('starts new work right after clear(), even if the aborted job never settles', async () => {
    const started: string[] = [];
    const queue = createSerialQueue((id) => {
      started.push(id);
      return id === '1' ? new Promise<void>(() => {}) : Promise.resolve();
    });
    queue.enqueue('1');
    await flush();
    queue.clear();
    queue.enqueue('3');
    await flush();
    expect(started).toEqual(['1', '3']);
  });

  it('accepts new work after clear()', async () => {
    const started: string[] = [];
    const queue = createSerialQueue((id) => {
      started.push(id);
      return Promise.resolve();
    });
    queue.enqueue('1');
    queue.clear();
    queue.enqueue('3');
    await flush();
    expect(started).toContain('3');
  });
});
