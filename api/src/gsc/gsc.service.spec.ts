import { ConfigService } from '@nestjs/config';
import { google } from 'googleapis';
import { GscService } from './gsc.service';

const config = new ConfigService({ GSC_MOCK: '0', GSC_PACE_MS: '0' });
const access = { google_connection_id: 5, workspace_id: 2 };

describe('GscService with a Google connection', () => {
  afterEach(() => jest.restoreAllMocks());

  const setup = (list: jest.Mock) => {
    const tokens = {
      accessToken: jest.fn(async () => 'at'),
      forgetAccessToken: jest.fn(),
    };
    const api = jest
      .spyOn(google, 'searchconsole')
      .mockReturnValue({ sites: { list } } as never);
    return { svc: new GscService(config, tokens as never), tokens, api };
  };
  const ok = { data: { siteEntry: [{ siteUrl: 'https://a/' }] } };

  it("uses the connection's token for its own workspace", async () => {
    const { svc, tokens, api } = setup(jest.fn(async () => ok));
    await svc.listSites(access);
    expect(tokens.accessToken).toHaveBeenCalledWith(5, 2);
    const { auth } = api.mock.calls[0][0] as unknown as {
      auth: { credentials: object };
    };
    expect(auth.credentials).toEqual({ access_token: 'at' });
  });

  it('renews once after a 401, then gives up', async () => {
    const denied = Object.assign(new Error('unauthorized'), { code: 401 });
    const once = setup(
      jest.fn().mockRejectedValueOnce(denied).mockResolvedValue(ok),
    );
    await expect(once.svc.listSites(access)).resolves.toHaveLength(1);
    expect(once.tokens.forgetAccessToken).toHaveBeenCalledWith(5);

    const always = jest.fn().mockRejectedValue(denied);
    await expect(setup(always).svc.listSites(access)).rejects.toThrow(
      'unauthorized',
    );
    expect(always).toHaveBeenCalledTimes(2);
  });

  it('never falls back to the service account', async () => {
    const list = jest.fn(async () => ok);
    const { svc, tokens } = setup(list);
    tokens.accessToken.mockRejectedValue(new Error('gone'));
    await expect(svc.listSites(access)).rejects.toThrow('gone');
    expect(list).not.toHaveBeenCalled();
  });
});
