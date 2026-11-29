// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepScreenAwake, trackVisualViewport } from './device';

const flush = () => new Promise((r) => setTimeout(r, 0));
const stops: (() => void)[] = [];
let visibility: DocumentVisibilityState = 'visible';
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });

function stub(target: object, key: string, value: unknown) {
  Object.defineProperty(target, key, { configurable: true, writable: true, value });
}

afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  visibility = 'visible';
  stub(window, 'visualViewport', undefined);
  Reflect.deleteProperty(navigator, 'wakeLock');
});

describe('trackVisualViewport', () => {
  it('mirrors the visual viewport into CSS variables and follows resizes', () => {
    const viewport = Object.assign(new EventTarget(), { height: 812, offsetTop: 0 });
    stub(window, 'visualViewport', viewport);
    const target = document.createElement('div');

    stops.push(trackVisualViewport(target));
    expect(target.style.getPropertyValue('--vvh')).toBe('812px');

    Object.assign(viewport, { height: 480, offsetTop: 120 });
    viewport.dispatchEvent(new Event('resize'));
    expect(target.style.getPropertyValue('--vvh')).toBe('480px');
    expect(target.style.getPropertyValue('--vv-top')).toBe('120px');
  });

  it('flags when the on-screen keyboard takes a large part of the screen', () => {
    const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0 });
    stub(window, 'visualViewport', viewport);
    const target = document.createElement('div');
    stops.push(trackVisualViewport(target));
    expect(target.dataset.keyboard).toBe('closed');

    viewport.height = window.innerHeight - 100; // exactly the threshold: not yet a keyboard
    viewport.dispatchEvent(new Event('resize'));
    expect(target.dataset.keyboard).toBe('closed');

    viewport.height = window.innerHeight - 300;
    viewport.dispatchEvent(new Event('resize'));
    expect(target.dataset.keyboard).toBe('open');
  });

  it('leaves the CSS fallback alone when the browser has no visualViewport', () => {
    const target = document.createElement('div');
    trackVisualViewport(target);
    expect(target.style.getPropertyValue('--vvh')).toBe('');
  });
});

describe('keepScreenAwake', () => {
  it('holds one wake lock while visible and takes it again after the page comes back', async () => {
    const sentinel = { released: false };
    const request = vi.fn().mockResolvedValue(sentinel);
    stub(navigator, 'wakeLock', { request });

    stops.push(keepScreenAwake());
    await flush();
    document.dispatchEvent(new Event('pointerdown'));
    expect(request).toHaveBeenCalledTimes(1); // already held: no second lock

    sentinel.released = true; // the browser releases it when the page is hidden
    document.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not ask while the page is hidden', () => {
    visibility = 'hidden';
    const request = vi.fn().mockResolvedValue({ released: false });
    stub(navigator, 'wakeLock', { request });
    stops.push(keepScreenAwake());
    expect(request).not.toHaveBeenCalled();
  });

  it('tries again on the next tap when the browser refuses', async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error('NotAllowedError')).mockResolvedValue({ released: false });
    stub(navigator, 'wakeLock', { request });
    stops.push(keepScreenAwake());
    await flush();
    document.dispatchEvent(new Event('pointerdown'));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does nothing where the Wake Lock API is missing', () => {
    expect(() => stops.push(keepScreenAwake())).not.toThrow();
  });
});
