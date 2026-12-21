import { describe, expect, it, vi } from 'vitest';
import { Channel, newSecret, roomKeys } from './seal';

async function pair(secret = newSecret()) {
  const [a, b] = [await roomKeys(secret), await roomKeys(secret)];
  return { host: new Channel(a.host, a.guest), guest: new Channel(b.guest, b.host), again: () => new Channel(b.guest, b.host) };
}

describe('roomKeys', () => {
  it('gives every phone with the same secret the same room id, computed independently with HKDF-SHA-256', async () => {
    const keys = await roomKeys('AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8');
    expect(keys.id).toBe('-yKojRc57VggUcNlzF9evQ');
  });

  it('makes a new 32-byte secret every time', () => {
    const secrets = Array.from({ length: 50 }, newSecret);
    expect(new Set(secrets).size).toBe(50);
    secrets.forEach((s) => expect(s).toMatch(/^[A-Za-z0-9_-]{43}$/));
  });
});

describe('Channel', () => {
  it('carries messages both ways and hides them', async () => {
    const { host, guest } = await pair();
    const sealed = await host.seal({ text: '많이 드세요' });
    expect(new TextDecoder().decode(sealed)).not.toContain('드세요');
    expect(await guest.open(sealed)).toEqual({ text: '많이 드세요' });
    expect(await host.open(await guest.seal({ type: 'join' }))).toEqual({ type: 'join' });
  });

  it('keeps the order of the calls, also for messages of very different sizes', async () => {
    const { host, guest } = await pair();
    const frames = await Promise.all([40_000, 1, 20_000, 2].map((n) => host.seal({ n, pad: 'x'.repeat(n) })));
    const opened = await Promise.all(frames.map((f) => guest.open(f)));
    expect(opened.map((m) => (m as { n: number }).n)).toEqual([40_000, 1, 20_000, 2]);
  });

  it('opens messages in the order they arrived, even when an early one takes longer', async () => {
    const { host, guest } = await pair();
    const frames = [await host.seal({ n: 1 }), await host.seal({ n: 2 })];
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(async (...args) => {
      await new Promise((r) => setTimeout(r, 20));
      return decrypt(...args);
    });
    expect(await Promise.all(frames.map((f) => guest.open(f)))).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it('ignores a changed, foreign, truncated or repeated message, and one that arrives after a newer one', async () => {
    const { host, guest } = await pair();
    const [first, second, third] = [await host.seal({ n: 1 }), await host.seal({ n: 2 }), await host.seal({ n: 3 })];
    const changed = Uint8Array.from(first);
    changed[20]! ^= 1;
    expect(await guest.open(changed)).toBeNull();
    expect(await guest.open(await (await pair()).host.seal({ n: 1 }))).toBeNull();
    expect(await guest.open(first.slice(0, 5))).toBeNull();
    expect(await guest.open(second)).toEqual({ n: 2 });
    expect(await guest.open(second)).toBeNull();
    expect(await guest.open(first)).toBeNull();
    expect(await guest.open(third)).toEqual({ n: 3 });
  });

  it('does not accept a phone’s own messages sent back to it', async () => {
    const { host } = await pair();
    expect(await host.open(await host.seal({ n: 1 }))).toBeNull();
  });

  it('accepts the same phone again after a reload', async () => {
    const { host, guest, again } = await pair();
    await host.open(await guest.seal({ n: 1 }));
    await host.open(await guest.seal({ n: 2 }));
    expect(await host.open(await again().seal({ n: 'reloaded' }))).toEqual({ n: 'reloaded' });
  });
});
