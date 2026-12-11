import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import puppeteer from 'puppeteer';

import { WebScraper } from '../src/scraper';

// axios is real here; the local server stands in for an internal service.
let server: Server;
let port: number;
let hits = 0;

beforeAll(async () => {
  server = createServer((_req, res) => {
    hits++;
    res.setHeader('content-type', 'text/html');
    res.end('<h1>internal</h1>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address() as AddressInfo);
});

afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  hits = 0;
  jest.clearAllMocks();
});

const cheerio = (blockPrivateNetworks?: boolean) =>
  new WebScraper({
    throttle: 0,
    usePuppeteer: false,
    rules: { title: 'h1' },
    blockPrivateNetworks,
  });

describe('blockPrivateNetworks (static HTML)', () => {
  it('is off by default, so local addresses still work', async () => {
    await expect(cheerio().scrape(`http://127.0.0.1:${port}/`)).resolves.toEqual({
      title: 'internal',
    });
  });

  it.each([
    ['an IP literal', () => `http://127.0.0.1:${port}/`],
    ['a name that resolves to it', () => `http://localhost:${port}/`],
  ])('blocks %s without contacting the server', async (_label, url) => {
    await expect(cheerio(true).scrape(url())).rejects.toThrow(
      'Blocked request to a private network address',
    );
    expect(hits).toBe(0);
  });
});

describe('blockPrivateNetworks (Puppeteer)', () => {
  type Handler = (req: unknown) => Promise<void> | void;

  const mockPage = () => {
    const handlers: Record<string, Handler> = {};
    const page = {
      setRequestInterception: jest.fn().mockResolvedValue(undefined),
      on: jest.fn((event: string, handler: Handler) => {
        handlers[event] = handler;
      }),
      goto: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn().mockResolvedValue('ok'),
    };
    (puppeteer.launch as jest.Mock).mockResolvedValue({
      newPage: jest.fn().mockResolvedValue(page),
      close: jest.fn().mockResolvedValue(undefined),
    });
    return { page, handlers };
  };

  const request = (url: string) => ({
    url: () => url,
    abort: jest.fn().mockResolvedValue(undefined),
    continue: jest.fn().mockResolvedValue(undefined),
  });

  const scraper = (blockPrivateNetworks?: boolean) =>
    new WebScraper({ throttle: 0, rules: { t: 'h1' }, blockPrivateNetworks });

  it('does not intercept requests by default', async () => {
    const { page } = mockPage();

    await scraper().scrape('http://93.184.215.14/');

    expect(page.setRequestInterception).not.toHaveBeenCalled();
  });

  it('rejects a private start URL before launching a browser', async () => {
    mockPage();

    await expect(scraper(true).scrape('http://169.254.169.254/')).rejects.toThrow(
      'Blocked request to a private network address',
    );
    expect(puppeteer.launch).not.toHaveBeenCalled();
  });

  it('aborts private requests the page makes and continues public ones', async () => {
    const { page, handlers } = mockPage();

    await scraper(true).scrape('http://93.184.215.14/');

    expect(page.setRequestInterception).toHaveBeenCalledWith(true);
    const internal = request('http://169.254.169.254/latest/meta-data/');
    const external = request('https://93.184.215.14/app.js');
    const inline = request('data:image/png;base64,AAAA');
    await handlers.request(internal);
    await handlers.request(external);
    await handlers.request(inline);

    expect(internal.abort).toHaveBeenCalled();
    expect(internal.continue).not.toHaveBeenCalled();
    expect(external.continue).toHaveBeenCalled();
    expect(inline.continue).toHaveBeenCalled();
  });

  it('swallows errors from requests that end mid-flight (e.g. page closed)', async () => {
    const { handlers } = mockPage();
    await scraper(true).scrape('http://93.184.215.14/');
    const closed = request('https://93.184.215.14/late.js');
    closed.continue.mockRejectedValue(new Error('Target closed'));

    await expect(handlers.request(closed)).resolves.toBeUndefined();
  });
});
