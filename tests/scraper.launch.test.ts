import puppeteer from 'puppeteer';

import { WebScraper } from '../src/scraper';

const mockBrowser = () => {
  (puppeteer.launch as jest.Mock).mockResolvedValue({
    newPage: jest.fn().mockResolvedValue({
      goto: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn().mockResolvedValue('x'),
      setRequestInterception: jest.fn().mockResolvedValue(undefined),
      on: jest.fn(),
    }),
    close: jest.fn().mockResolvedValue(undefined),
  });
};

describe('launchOptions', () => {
  beforeEach(mockBrowser);
  afterEach(() => jest.clearAllMocks());

  it('passes launchOptions to puppeteer.launch', async () => {
    const launchOptions = { args: ['--no-sandbox'], headless: true };

    await new WebScraper({ throttle: 0, rules: { t: 'h1' }, launchOptions }).scrape(
      'https://example.com',
    );

    expect(puppeteer.launch).toHaveBeenCalledWith(launchOptions);
  });

  it('launches with Puppeteer defaults when launchOptions is omitted', async () => {
    await new WebScraper({ throttle: 0, rules: { t: 'h1' } }).scrape(
      'https://example.com',
    );

    expect(puppeteer.launch).toHaveBeenCalledWith(undefined);
  });

  it('is ignored for static (Cheerio) scraping', async () => {
    const scraper = new WebScraper({
      throttle: 0,
      usePuppeteer: false,
      launchOptions: { args: ['--no-sandbox'] },
      blockPrivateNetworks: true,
    });

    await expect(scraper.scrape('http://127.0.0.1/')).rejects.toThrow(
      'Blocked request to a private network address',
    );
    expect(puppeteer.launch).not.toHaveBeenCalled();
  });
});
