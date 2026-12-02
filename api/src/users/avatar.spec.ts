import { avatarHash } from './avatar';

describe('avatarHash', () => {
  it('is the SHA-256 of the trimmed, lower-cased email', () => {
    // reference value from the Gravatar documentation
    expect(avatarHash('MyEmailAddress@example.com ')).toBe(
      '84059b07d4be67b806386c0aad8070a23f18836bbaae342275dc0a83414c32ee',
    );
  });

  it('gives the same value whatever the case or padding', () => {
    expect(avatarHash('  A@B.co')).toBe(avatarHash('a@b.co'));
  });
});
