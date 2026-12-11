import dns from 'dns';

import {
  assertPublicUrl,
  blockPrivateRedirects,
  isPrivateAddress,
  publicOnlyLookup,
} from '../src/network';

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::a9fe:a9fe',
    '64:ff9b::169.254.169.254',
    '64:ff9b:0:0:0:0:a9fe:a9fe',
  ])('blocks %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '93.184.215.14',
    '172.32.0.1',
    '2606:4700::1111',
    '64:ff9b::808:808',
  ])('allows public %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('assertPublicUrl', () => {
  it.each([
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]:8080/',
    'http://[::ffff:127.0.0.1]/',
    'http://0x7f000001/',
    'http://2130706433/',
    'http://localhost:3000/',
  ])('rejects %s', async (url) => {
    await expect(assertPublicUrl(url)).rejects.toThrow(
      'Blocked request to a private network address',
    );
  });

  it('allows a public IP literal without a DNS lookup', async () => {
    await expect(assertPublicUrl('https://93.184.215.14/')).resolves.toBeUndefined();
  });
});

describe('publicOnlyLookup', () => {
  const lookup = (host: string, options: object = {}) =>
    new Promise((resolve, reject) =>
      publicOnlyLookup(host, options, (err, address, family) =>
        err ? reject(err) : resolve({ address, family }),
      ),
    );

  it('fails resolution when a name resolves to a private address', async () => {
    await expect(lookup('localhost')).rejects.toThrow(
      'Blocked request to a private network address',
    );
  });

  describe('with stubbed DNS', () => {
    const resolveTo = (...addresses: [string, number][]) =>
      jest.spyOn(dns, 'lookup').mockImplementation(((
        _host: string,
        _opts: object,
        cb: (err: null, a: { address: string; family: number }[]) => void,
      ) =>
        cb(
          null,
          addresses.map(([address, family]) => ({ address, family })),
        )) as never);

    afterEach(() => jest.restoreAllMocks());

    it('returns the first address for a public name', async () => {
      resolveTo(['93.184.215.14', 4], ['2606:2800::1', 6]);

      await expect(lookup('example.test')).resolves.toEqual({
        address: '93.184.215.14',
        family: 4,
      });
    });

    it('returns every address in all-addresses mode', async () => {
      resolveTo(['93.184.215.14', 4], ['2606:2800::1', 6]);

      await expect(lookup('example.test', { all: true })).resolves.toEqual({
        address: [
          { address: '93.184.215.14', family: 4 },
          { address: '2606:2800::1', family: 6 },
        ],
        family: undefined,
      });
    });

    it('blocks a name that resolves to both public and private addresses', async () => {
      resolveTo(['93.184.215.14', 4], ['10.0.0.5', 4]);

      await expect(lookup('mixed.test')).rejects.toThrow(
        'Blocked request to a private network address: mixed.test (10.0.0.5)',
      );
    });

    it('passes DNS errors through', async () => {
      jest
        .spyOn(dns, 'lookup')
        .mockImplementation(((_h: string, _o: object, cb: (e: Error) => void) =>
          cb(new Error('ENOTFOUND'))) as never);

      await expect(lookup('missing.test')).rejects.toThrow('ENOTFOUND');
    });
  });

  it('fails resolution in all-addresses mode too', async () => {
    await expect(lookup('localhost', { all: true })).rejects.toThrow(
      'Blocked request to a private network address',
    );
  });
});

describe('blockPrivateRedirects', () => {
  it('throws when a redirect targets a private IP literal', () => {
    expect(() => blockPrivateRedirects({ hostname: '169.254.169.254' })).toThrow(
      'Blocked request to a private network address',
    );
  });

  it('allows redirects to public IP literals and hostnames (checked at lookup)', () => {
    expect(() => blockPrivateRedirects({ hostname: '93.184.215.14' })).not.toThrow();
    expect(() => blockPrivateRedirects({ hostname: 'example.com' })).not.toThrow();
    expect(() => blockPrivateRedirects({})).not.toThrow();
  });
});
