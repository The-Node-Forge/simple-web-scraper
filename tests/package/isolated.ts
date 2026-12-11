import WebScraperDefault, {
  WebScraper,
  exportToCSV,
  exportToJSON,
  type ScraperOptions,
} from '@the-node-forge/simple-web-scraper';

const options: ScraperOptions = {
  usePuppeteer: false,
  blockPrivateNetworks: true,
  rules: { title: 'h1' },
  launchOptions: { args: ['--no-sandbox'], headless: true },
};
const scraper: WebScraper = new WebScraperDefault(options);
void scraper.scrape('https://example.com');
exportToCSV([{ a: 1 }], 'out.csv', { preserveNulls: true });
exportToJSON({ a: 1 }, 'out.json');
