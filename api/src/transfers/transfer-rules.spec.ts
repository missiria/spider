import {
  TRANSFER_CODE_RE,
  hashTransferCode,
  isTransferNext,
  maskEmail,
  newTransferCode,
  normalizeEmail,
  stripPropertyFromAlertConfig,
} from './transfer-rules';

describe('transfer rules (MISS-0204)', () => {
  it('codes are 43-char base64url, unique, and only their hash is stable', () => {
    const a = newTransferCode();
    const b = newTransferCode();
    expect(a).toMatch(TRANSFER_CODE_RE);
    expect(a).not.toBe(b);
    expect(hashTransferCode(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashTransferCode(a)).toBe(hashTransferCode(a));
    expect(hashTransferCode(a)).not.toBe(hashTransferCode(b));
  });

  it('normalizes emails', () => {
    expect(normalizeEmail('  Jane@Example.COM ')).toBe('jane@example.com');
  });

  it('only accepts an accept-transfer path as signup next', () => {
    const code = newTransferCode();
    expect(isTransferNext(`/transfers/accept?code=${code}`)).toBe(true);
    expect(
      isTransferNext(`https://evil.test/transfers/accept?code=${code}`),
    ).toBe(false);
    expect(isTransferNext('/transfers/accept?code=short')).toBe(false);
    expect(isTransferNext(`/transfers/accept?code=${code}&x=1`)).toBe(false);
    expect(isTransferNext('/properties')).toBe(false);
    expect(isTransferNext(undefined)).toBe(false);
  });

  it('masks emails', () => {
    expect(maskEmail('jane.doe@example.com')).toBe('ja***@example.com');
    expect(maskEmail('j@example.com')).toBe('j***@example.com');
    expect(maskEmail('broken')).toBe('***');
  });

  it('strips a property from an alert rule config only when present', () => {
    const cfg = JSON.stringify({ property_ids: [3, 7], sync_failed: true });
    expect(JSON.parse(stripPropertyFromAlertConfig(cfg, 7)!)).toEqual({
      property_ids: [3],
      sync_failed: true,
    });
    expect(stripPropertyFromAlertConfig(cfg, 9)).toBeNull();
    expect(stripPropertyFromAlertConfig('{bad', 7)).toBeNull();
    expect(stripPropertyFromAlertConfig('{}', 7)).toBeNull();
  });
});
