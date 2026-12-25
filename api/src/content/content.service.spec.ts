import { inProperty } from './content.service';

describe('inProperty', () => {
  const site = 'https://www.example.com/';

  it('accepts page URLs as Search Console reports them', () => {
    for (const url of [
      'https://www.example.com/blog/post/',
      'https://www.example.com/blog/post/#section-2',
      'https://www.example.com/?utm_source=newsletter',
      'https://www.example.com/caf%C3%A9/',
    ])
      expect(inProperty(site, url)).toBe(true);
    expect(
      inProperty('sc-domain:example.com', 'https://shop.example.com/'),
    ).toBe(true);
  });

  it('refuses other sites, other protocols and broken URLs', () => {
    for (const url of [
      'https://evil.example/',
      'https://www.example.com.evil.example/#https://www.example.com/',
      'http://www.example.com/',
      'javascript:alert(1)',
      '/blog/post/',
      `https://www.example.com/${'a'.repeat(2048)}`,
    ])
      expect(inProperty(site, url)).toBe(false);
    expect(
      inProperty('https://www.example.com/shop/', 'https://www.example.com/a/'),
    ).toBe(false);
  });
});
