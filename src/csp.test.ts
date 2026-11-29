import { describe, expect, it } from 'vitest';
import { CSP } from './csp';

const directive = (name: string) => CSP.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';

describe('production CSP', () => {
  it('lets the app reach https APIs and wss:// listening engines, and nothing over plain http or ws', () => {
    expect(directive('connect-src').split(' ').slice(1)).toEqual(['https:', 'wss:']);
  });

  it('only runs same-origin code (the capture worklet included)', () => {
    expect(directive('script-src')).toBe("script-src 'self'");
    expect(directive('object-src')).toBe("object-src 'none'");
  });
});
