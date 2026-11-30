// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createToast } from './toast';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('toast', () => {
  it('shows a status message and hides it after five seconds', () => {
    const toast = createToast();
    document.body.append(toast.root);

    toast.show('Saved');

    expect(toast.root.hidden).toBe(false);
    expect(toast.root.textContent).toBe('Saved');
    expect(toast.root.getAttribute('role')).toBe('status');
    expect(toast.root.getAttribute('aria-live')).toBe('polite');

    vi.advanceTimersByTime(4_999);
    expect(toast.root.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(toast.root.hidden).toBe(true);
    expect(toast.root.textContent).toBe('');
  });

  it('gives a newer message its own five seconds', () => {
    const toast = createToast();

    toast.show('One');
    vi.advanceTimersByTime(4_000);
    toast.show('Two');
    vi.advanceTimersByTime(4_000);

    expect(toast.root.hidden).toBe(false);
    expect(toast.root.textContent).toBe('Two');
    vi.advanceTimersByTime(1_000);
    expect(toast.root.hidden).toBe(true);
  });
});
