/**
 * Runs one job at a time, in enqueue order. Serial on purpose: each translation's
 * context must include the translation of the message sent just before it.
 */
export interface SerialQueue {
  enqueue(id: string): void;
  has(id: string): boolean;
  /** Queued but not started yet. */
  isWaiting(id: string): boolean;
  /** Aborts the running job and drops the queued ones. */
  clear(): void;
}

type Worker = (id: string, signal: AbortSignal) => Promise<void>;

interface Job {
  id: string;
  controller: AbortController;
}

// Surfaces the error as uncaught (visible in devtools) without stopping the queue.
const reportUncaught = (err: unknown) =>
  queueMicrotask(() => {
    throw err;
  });

export function createSerialQueue(worker: Worker, onError: (err: unknown) => void = reportUncaught): SerialQueue {
  let queued: readonly string[] = [];
  let running: Job | null = null;

  const next = () => {
    const [id, ...rest] = queued;
    if (running || id === undefined) return;
    queued = rest;
    const job: Job = { id, controller: new AbortController() };
    running = job;
    Promise.resolve()
      .then(() => worker(job.id, job.controller.signal))
      .catch(onError)
      .finally(() => {
        if (running === job) running = null;
        next();
      });
  };

  const has = (id: string) => running?.id === id || queued.includes(id);

  return {
    enqueue(id) {
      if (has(id)) return;
      queued = [...queued, id];
      next();
    },
    has,
    isWaiting: (id) => queued.includes(id),
    clear() {
      queued = [];
      running?.controller.abort();
      running = null;
    },
  };
}
