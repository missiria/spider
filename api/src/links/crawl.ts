import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { setTimeout as wait } from 'node:timers/promises';
import { parse, DefaultTreeAdapterMap } from 'parse5';
import { resolvePublicAddress } from '../integrations/ssrf';

export type Link = {
  to: string;
  anchor: string;
  placement: 'body' | 'menu' | 'footer';
};
export type Page = {
  url: string;
  at: string;
  status: number;
  canonical?: string;
  redirect?: string;
  title?: string;
  links: Link[];
  imageAudit?: {
    checked: number;
    findings: {
      url: string;
      kind: 'missing' | 'empty';
      placement: Link['placement'];
    }[];
  };
  error?: string;
};
export type Snapshot = { at: string; pages: Page[]; partial: boolean };
export function scope(site: string) {
  const domain = site.startsWith('sc-domain:');
  const home = new URL(domain ? 'https://' + site.slice(10) : site);
  function internal(raw: string, base = home.href) {
    try {
      const u = new URL(raw, base);
      if (
        !/^https?:$/.test(u.protocol) ||
        u.port ||
        u.username ||
        u.password ||
        u.href.length > 2048
      )
        return;
      if (
        domain
          ? u.hostname !== home.hostname &&
            !u.hostname.endsWith('.' + home.hostname)
          : u.origin !== home.origin || !u.pathname.startsWith(home.pathname)
      )
        return;
      u.hash = '';
      for (const key of [...u.searchParams.keys()])
        if (/^(utm_|fbclid$|gclid$)/i.test(key)) u.searchParams.delete(key);
      if (
        [...u.searchParams.keys()].some((k) =>
          /^(add-to-cart|remove_item|_wpnonce|token|logout|password)$/i.test(k),
        )
      )
        return;
      return u.href;
    } catch {
      return;
    }
  }
  return { home: home.href, internal };
}

type Element = DefaultTreeAdapterMap['element'];
type Node = DefaultTreeAdapterMap['node'];
function attr(e: Element, name: string) {
  return e.attrs.find((a) => a.name === name)?.value;
}
function content(node: Node): string {
  if ('value' in node) return node.value;
  if ('tagName' in node && node.tagName === 'img')
    return attr(node, 'alt') || '';
  return 'childNodes' in node
    ? node.childNodes
        .map(content)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 250)
    : '';
}
export function extract(page: Page, html: string, site: string) {
  const { internal } = scope(site);
  const seen = new Set<string>();
  let base = page.url;
  const images: NonNullable<Page['imageAudit']> = { checked: 0, findings: [] };
  function visit(node: Node, placement: Link['placement']) {
    if ('tagName' in node) {
      const tag = node.tagName;
      if (
        ['script', 'style', 'template', 'noscript'].includes(tag) ||
        attr(node, 'hidden') !== undefined
      )
        return;
      if (tag === 'footer' || attr(node, 'role') === 'contentinfo')
        placement = 'footer';
      else if (
        placement !== 'footer' &&
        (tag === 'nav' ||
          attr(node, 'role') === 'navigation' ||
          /\bmenu\b/.test(attr(node, 'class') || ''))
      )
        placement = 'menu';
      // Inspect markup only. Image hosts (including external CDNs) are never fetched.
      if (tag === 'img') {
        const src =
          attr(node, 'data-src') ||
          attr(node, 'data-lazy-src') ||
          attr(node, 'src') ||
          attr(node, 'srcset')?.trim().split(/\s+/)[0];
        if (src?.trim()) {
          try {
            const image = new URL(src, base);
            if (
              /^https?:$/.test(image.protocol) &&
              !image.username &&
              !image.password &&
              image.href.length <= 2048
            ) {
              images.checked++;
              const alt = attr(node, 'alt');
              if (!alt?.trim()) {
                image.hash = '';
                images.findings.push({
                  url: image.href,
                  kind: alt === undefined ? 'missing' : 'empty',
                  placement,
                });
              }
            }
          } catch {
            /* ignore invalid image URLs */
          }
        }
      }
      if (tag === 'title') page.title = content(node);
      const href = attr(node, 'href');
      if (tag === 'base' && href) {
        try {
          base = new URL(href, page.url).href;
        } catch {
          /* invalid base */
        }
      }
      if (tag === 'link' && attr(node, 'rel')?.includes('canonical') && href) {
        try {
          page.canonical = new URL(href, base).href.slice(0, 2048);
        } catch {
          /* invalid canonical */
        }
      }
      if (tag === 'a' && href) {
        const to = internal(href, base);
        if (
          to &&
          to !== page.url &&
          !/\.(png|jpe?g|gif|webp|svg|mp4|zip|css|js|woff2?)$/i.test(
            new URL(to).pathname,
          )
        ) {
          const link = {
            to,
            placement,
            anchor: (content(node) || attr(node, 'aria-label') || '').slice(
              0,
              250,
            ),
          };
          const key = JSON.stringify(link);
          if (!seen.has(key)) {
            page.links.push(link);
            seen.add(key);
          }
        }
      }
    }
    if ('childNodes' in node)
      for (const child of node.childNodes) visit(child, placement);
  }
  visit(parse(html), 'body');
  page.imageAudit = images;
}

async function read(url: string) {
  const u = new URL(url);
  const { address, family } = await resolvePublicAddress(u.hostname);
  return new Promise<{ status: number; location?: string; html?: string }>(
    (resolve, reject) => {
      const req = (u.protocol === 'https:' ? https : http)(
        u,
        {
          agent: false,
          family,
          lookup: (_host, _options, done) => done(null, address, family),
          signal: AbortSignal.timeout(10000),
          headers: { 'User-Agent': 'Spider-LinkMap/1.0', Accept: 'text/html' },
        },
        (res) => {
          const status = res.statusCode || 0;
          if (
            status !== 200 ||
            !res.headers['content-type']?.includes('html')
          ) {
            resolve({ status, location: res.headers.location });
            res.destroy();
            return;
          }
          let html = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            html += chunk;
            if (html.length > 2000000) res.destroy(new Error('Large page'));
          });
          res.on('error', reject);
          res.on('end', () => resolve({ status, html }));
        },
      );
      req.on('error', reject);
      req.end();
    },
  );
}

// Redirects re-enter the same checked queue. Never follow a Location blindly.
export async function crawl(
  site: string,
  seeds: string[],
  progress: (n: number) => void,
  fetchPage = read,
  delay = 200,
) {
  const { home, internal } = scope(site);
  const queue = new Set([home]);
  for (const seed of seeds) {
    const url = internal(seed);
    if (url) queue.add(url);
  }
  const pages: Page[] = [];
  let bytes = 0;
  const deadline = Date.now() + 15 * 60000;
  for (const url of queue) {
    if (pages.length >= 1000 || Date.now() > deadline) break;
    const page: Page = {
      url,
      at: new Date().toISOString(),
      status: 0,
      links: [],
    };
    try {
      const { status, location, html } = await fetchPage(url);
      page.status = status;
      if (status >= 300 && status < 400) {
        page.redirect = location && internal(location, url);
        if (page.redirect) queue.add(page.redirect);
        else page.error = 'Redirect outside property or invalid';
      } else if (html !== undefined) {
        extract(page, html, site);
        for (const link of page.links) queue.add(link.to);
      } else if (status === 200) page.error = 'Non-HTML resource';
    } catch {
      page.error = 'Could not read page';
      page.links = [];
    }
    bytes += Buffer.byteLength(JSON.stringify(page));
    if (bytes > 8000000) break;
    pages.push(page);
    progress(pages.length);
    if (delay) await wait(delay);
  }
  return {
    at: new Date().toISOString(),
    pages,
    partial:
      pages.length < queue.size ||
      pages.some(
        (p) =>
          !!p.error || p.status >= 500 || [401, 403, 429].includes(p.status),
      ),
  };
}
