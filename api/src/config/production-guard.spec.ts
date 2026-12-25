import { assertProductionConfig } from './production-guard';

const logger = { warn: jest.fn(), error: jest.fn() };

describe('assertProductionConfig', () => {
  beforeEach(() => jest.clearAllMocks());

  it('throws in production with placeholder secrets and lists every problem', () => {
    expect(() =>
      assertProductionConfig(
        {
          NODE_ENV: 'production',
          JWT_SECRET: 'replace-with-a-long-random-secret',
          ADMIN_PASSWORD: 'admin12345',
          GSC_MOCK: '1',
          CORS_ORIGINS: '',
        },
        logger,
      ),
    ).toThrow(
      /JWT_SECRET.*ADMIN_PASSWORD.*GSC_MOCK.*INTERNAL_PROXY_SECRET.*CORS_ORIGINS/s,
    );
    expect(logger.error).toHaveBeenCalledTimes(5);
  });

  it('passes in production with real values', () => {
    expect(() =>
      assertProductionConfig(
        {
          NODE_ENV: 'production',
          JWT_SECRET: 'x'.repeat(40),
          ADMIN_PASSWORD: 'S0me-long-passphrase!',
          GSC_MOCK: '0',
          CORS_ORIGINS: 'https://spider.missiria.dev',
          INTERNAL_PROXY_SECRET: 'p'.repeat(24),
        },
        logger,
      ),
    ).not.toThrow();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('refuses half a Google sign-in configuration', () => {
    const base = {
      NODE_ENV: 'production',
      JWT_SECRET: 'x'.repeat(40),
      ADMIN_PASSWORD: 'S0me-long-passphrase!',
      CORS_ORIGINS: 'https://spider.missiria.dev',
      INTERNAL_PROXY_SECRET: 'p'.repeat(24),
      GOOGLE_CLIENT_ID: 'id',
    };
    expect(() => assertProductionConfig(base, logger)).toThrow(
      /GOOGLE_CLIENT_SECRET.*GOOGLE_TOKEN_KEY.*APP_PUBLIC_URL/s,
    );
    expect(() =>
      assertProductionConfig(
        {
          ...base,
          GOOGLE_CLIENT_SECRET: 'secret',
          GOOGLE_TOKEN_KEY: Buffer.alloc(32, 1).toString('base64'),
          APP_PUBLIC_URL: 'https://spider.missiria.dev',
        },
        logger,
      ),
    ).not.toThrow();
  });

  it('only warns outside production', () => {
    expect(() =>
      assertProductionConfig(
        { NODE_ENV: 'development', JWT_SECRET: 'short', GSC_MOCK: '1' },
        logger,
      ),
    ).not.toThrow();
    expect(logger.warn).toHaveBeenCalled();
  });
});
