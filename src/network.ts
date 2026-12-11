import { lookup, promises as dns } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import type { AddressFamily, LookupAddress } from 'axios';

const privateRanges = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  privateRanges.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  privateRanges.addSubnet(network, prefix, 'ipv6');
}

const nat64 = new BlockList();
nat64.addSubnet('64:ff9b::', 96, 'ipv6');

/** IPv4 address embedded in the last 32 bits of an IPv6 address. */
function embeddedIPv4(address: string): string {
  const [head, tail = ''] = address.split('::');
  const toGroups = (part: string) =>
    part
      .split(':')
      .filter(Boolean)
      .flatMap((g) =>
        g.includes('.')
          ? (([a, b, c, d]) => [(a << 8) | b, (c << 8) | d])(
              g.split('.').map(Number),
            )
          : [parseInt(g, 16)],
      );
  const groups = [...toGroups(head), ...toGroups(tail)];
  const [hi, lo] = groups.slice(-2);
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.');
}

/** Loopback, private, link-local (incl. cloud metadata), CGNAT, multicast and reserved ranges. */
export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return privateRanges.check(address, 'ipv4');
  if (family !== 6) return false;
  if (nat64.check(address, 'ipv6')) {
    return privateRanges.check(embeddedIPv4(address), 'ipv4');
  }
  return privateRanges.check(address, 'ipv6');
}

const stripBrackets = (host: string) => host.replace(/^\[|\]$/g, '');

function blockedError(host: string, address: string): Error {
  const target = host === address ? host : `${host} (${address})`;
  return new Error(`Blocked request to a private network address: ${target}`);
}

/** Rejects if the URL's host is, or resolves to, a private address. */
export async function assertPublicUrl(url: string): Promise<void> {
  const host = stripBrackets(new URL(url).hostname);
  const addresses = isIP(host)
    ? [host]
    : (await dns.lookup(host, { all: true })).map((a) => a.address);
  const blocked = addresses.find(isPrivateAddress);
  if (blocked) throw blockedError(host, blocked);
}

type LookupCallback = (
  err: Error | null,
  address: LookupAddress | LookupAddress[],
  family?: AddressFamily,
) => void;

/**
 * `dns.lookup` replacement that fails when any resolved address is private. Used at
 * connect time, so DNS rebinding and redirects to other hostnames are covered too.
 */
export function publicOnlyLookup(
  hostname: string,
  options: object,
  callback: LookupCallback,
): void {
  lookup(hostname, { ...options, all: true }, (err, resolved) => {
    if (err) return callback(err, []);
    const blocked = resolved.find((a) => isPrivateAddress(a.address));
    if (blocked) return callback(blockedError(hostname, blocked.address), []);
    const addresses = resolved.map(({ address, family }) => ({
      address,
      family: family as AddressFamily,
    }));
    if ((options as { all?: boolean }).all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

/** follow-redirects hook: IP-literal hosts skip DNS lookup, so check them here. */
export function blockPrivateRedirects(options: { hostname?: string }): void {
  const host = stripBrackets(options.hostname ?? '');
  if (isPrivateAddress(host)) throw blockedError(host, host);
}
