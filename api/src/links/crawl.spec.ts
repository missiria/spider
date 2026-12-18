import { crawl, scope } from './crawl';
const home = 'https://example.org/';
describe('property link discovery', () => {
  it('keeps sitemap orphans, resolves links once and does not follow external redirects', async () => {
    const seeds = Array.from({ length: 132 }, (_, i) => home + 'guide/' + i);
    const result = await crawl(
      home,
      seeds,
      () => {},
      async (url) => {
        if (url === home)
          return {
            status: 200,
            html: `<link rel="canonical" href="/"><nav><a href="/guide/0#intro">Read</a><a href="/guide/0">Read</a></nav><a href="other?utm_source=foo"><img alt="Details"></a><footer><a href="/missing">Missing</a></footer><a href="//elsewhere.org/">Offsite</a>`,
          };
        if (url === home + 'missing') return { status: 404 };
        if (url === home + 'other') return { status: 302, location: '/loop' };
        if (url === home + 'loop')
          return { status: 302, location: 'https://elsewhere.org/' };
        return { status: 200, html: '<a href="/">Home</a>' };
      },
      0,
    );
    expect(result.pages).toHaveLength(136);
    expect(result.pages[0].canonical).toBe(home);
    expect(result.pages[0].links).toEqual([
      { to: seeds[0], anchor: 'Read', placement: 'menu' },
      { to: home + 'other', anchor: 'Details', placement: 'body' },
      { to: home + 'missing', anchor: 'Missing', placement: 'footer' },
    ]);
    expect(result.pages.at(-1)?.error).toBeTruthy();
    expect(result.partial).toBe(true);
  });
  it('restricts domain, port, protocol, credentials and URL prefixes', () => {
    const { internal } = scope('sc-domain:example.org');
    expect(internal('https://www.example.org/')).toBe(
      'https://www.example.org/',
    );
    for (const url of [
      'https://badexample.org',
      'https://example.org:8000',
      'file:///etc',
      'https://user@example.org',
      '/?add-to-cart=5',
    ])
      expect(internal(url)).toBeUndefined();
    expect(scope(home + 'docs/').internal('/')).toBeUndefined();
  });
});

it('audits image markup per occurrence without requesting image resources', async () => {
  const visited: string[] = [];
  const result = await crawl(
    home,
    [],
    () => {},
    async (url) => {
      visited.push(url);
      return {
        status: 200,
        html: `<base href="/assets/"><nav><img src="logo.jpg"></nav>
 <img src="logo.jpg" alt="Brand"><img src="logo.jpg" alt="">
 <footer><img data-src="//cdn.example.org/image.jpg" alt="  "></footer>
 <img src="data:image/png,abc"><img hidden src="hidden.png"><img src="javascript:void(0)">`,
      };
    },
    0,
  );
  expect(visited).toEqual([home]);
  expect(result.pages[0].imageAudit).toEqual({
    checked: 4,
    findings: [
      { url: home + 'assets/logo.jpg', kind: 'missing', placement: 'menu' },
      { url: home + 'assets/logo.jpg', kind: 'empty', placement: 'body' },
      {
        url: 'https://cdn.example.org/image.jpg',
        kind: 'empty',
        placement: 'footer',
      },
    ],
  });
});
