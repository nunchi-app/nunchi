// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../core/types';
import { createPane } from './pane';

const handlers = { onSend: vi.fn(), onReply: vi.fn(), onRetry: vi.fn(), onOpenSettings: vi.fn() };
const msg = (id: string): Message => ({ id, from: 'a', text: `t${id}`, translation: `tr${id}`, status: 'done' });

/** A pane whose log has fake layout (jsdom has none): 200px tall, content height adjustable. */
function setup() {
  const pane = createPane('b', handlers);
  pane.configure('ko', 'en');
  const log = pane.root.querySelector('ol')!;
  const box = { height: 1000, top: 0 };
  Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => box.height });
  Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 200 });
  Object.defineProperty(log, 'scrollTop', { configurable: true, get: () => box.top, set: (v: number) => (box.top = v) });
  const userScrollsTo = (top: number) => {
    box.top = top;
    log.dispatchEvent(new Event('scroll'));
  };
  pane.render([msg('1')], new Map());
  return { pane, box, userScrollsTo };
}

afterEach(() => vi.unstubAllGlobals());

describe('pane redraws', () => {
  it('turns entry animations off for a full redraw, then back on for new bubbles', async () => {
    const { pane } = setup();
    const log = pane.root.querySelector('ol')!;
    pane.render([msg('1'), msg('2')], new Map());
    expect(log.hasAttribute('data-redraw')).toBe(true);
    await new Promise((r) => requestAnimationFrame(r));
    expect(log.hasAttribute('data-redraw')).toBe(false);
  });
});

describe('pane log follows the newest message', () => {
  it('starts at the end and keeps following growing content', () => {
    const { pane, box } = setup();
    expect(box.top).toBe(1000);
    box.height = 1200; // a streamed translation got longer
    pane.update(msg('1'));
    expect(box.top).toBe(1200);
  });

  it('stays put when the reader scrolled up, but still jumps to a new message', () => {
    const { pane, box, userScrollsTo } = setup();
    userScrollsTo(100);
    pane.update(msg('1'));
    expect(box.top).toBe(100);
    pane.update(msg('2'));
    expect(box.top).toBe(1000);
  });

  it('follows again once the reader is within 96px of the end, not at exactly 96px', () => {
    const { pane, box, userScrollsTo } = setup();
    userScrollsTo(704); // 1000 - 704 - 200 = 96
    pane.update(msg('1'));
    expect(box.top).toBe(704);
    userScrollsTo(705); // 95px from the end
    pane.update(msg('1'));
    expect(box.top).toBe(1000);
  });

  it('re-pins to the end when the log is resized (keyboard opens), unless the reader scrolled up', () => {
    let resized: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
      },
    );
    const { box, userScrollsTo } = setup();
    box.top = 500; // the log shrank under the keyboard without a scroll event
    resized();
    expect(box.top).toBe(1000);

    userScrollsTo(100);
    resized();
    expect(box.top).toBe(100);
  });
});
