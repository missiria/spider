import { randomBytes } from 'node:crypto';
import { decryptToken, encryptToken, parseTokenKey } from './token-cipher';

describe('token cipher', () => {
  const key = randomBytes(32);

  it('round-trips and never repeats itself', () => {
    const a = encryptToken('secret', key, 'ctx');
    expect(a).not.toContain('secret');
    expect(encryptToken('secret', key, 'ctx')).not.toBe(a);
    expect(decryptToken(a, key, 'ctx')).toBe('secret');
  });

  it('refuses another key, another context and any change', () => {
    const a = encryptToken('secret', key, 'ctx');
    expect(() => decryptToken(a, randomBytes(32), 'ctx')).toThrow();
    expect(() => decryptToken(a, key, 'other')).toThrow();
    const parts = a.split('.');
    parts[3] = Buffer.from('forged').toString('base64url');
    expect(() => decryptToken(parts.join('.'), key, 'ctx')).toThrow();
    expect(() => decryptToken('plain', key, 'ctx')).toThrow(/format/);
  });

  it('accepts only 32 bytes in base64 as a key', () => {
    expect(parseTokenKey(key.toString('base64'))).toEqual(key);
    for (const bad of [
      undefined,
      '',
      'short',
      randomBytes(16).toString('base64'),
    ])
      expect(parseTokenKey(bad)).toBeNull();
  });
});
