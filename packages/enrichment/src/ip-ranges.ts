import ipaddr from 'ipaddr.js';

/**
 * Large CIDR sets (tens of thousands of datacenter / VPN ranges) as sorted, merged intervals
 * with binary search: O(log n) per lookup, a few microseconds even for 50k ranges.
 * IPv4 uses numbers, IPv6 uses bigints.
 */
export class IpRangeSet {
  private v4: Array<[number, number]> = [];
  private v6: Array<[bigint, bigint]> = [];

  static from(lines: Iterable<string>): IpRangeSet {
    const set = new IpRangeSet();
    const v4: Array<[number, number]> = [];
    const v6: Array<[bigint, bigint]> = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const range = parseRange(line);
      if (!range) continue;
      if (range.v === 4) v4.push([range.start, range.end]);
      else v6.push([range.start, range.end]);
    }
    set.v4 = merge(v4, (x) => x + 1);
    set.v6 = merge(v6, (x) => x + 1n);
    return set;
  }

  has(ip: string): boolean {
    let addr: ipaddr.IPv4 | ipaddr.IPv6;
    try {
      addr = ipaddr.process(ip);
    } catch {
      return false;
    }
    return addr.kind() === 'ipv4' ? search(this.v4, v4ToNumber(addr as ipaddr.IPv4)) : search(this.v6, v6ToBigint(addr as ipaddr.IPv6));
  }

  get size(): number {
    return this.v4.length + this.v6.length;
  }
}

type Range = { v: 4; start: number; end: number } | { v: 6; start: bigint; end: bigint };

function parseRange(line: string): Range | null {
  try {
    const [addr, bits] = line.includes('/') ? ipaddr.parseCIDR(line) : ((a) => [a, a.kind() === 'ipv4' ? 32 : 128] as const)(ipaddr.parse(line));
    if (addr.kind() === 'ipv4') {
      const size = 2 ** (32 - bits);
      const start = Math.floor(v4ToNumber(addr as ipaddr.IPv4) / size) * size;
      return { v: 4, start, end: start + size - 1 };
    }
    const hostBits = BigInt(128 - bits);
    const start = (v6ToBigint(addr as ipaddr.IPv6) >> hostBits) << hostBits;
    return { v: 6, start, end: start + (1n << hostBits) - 1n };
  } catch {
    return null;
  }
}

function v4ToNumber(a: ipaddr.IPv4): number {
  return a.octets.reduce((n, o) => n * 256 + o, 0);
}

function v6ToBigint(a: ipaddr.IPv6): bigint {
  return a.parts.reduce((n, p) => (n << 16n) + BigInt(p), 0n);
}

function merge<T extends number | bigint>(ranges: Array<[T, T]>, next: (x: T) => T): Array<[T, T]> {
  ranges.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const out: Array<[T, T]> = [];
  for (const r of ranges) {
    const last = out[out.length - 1];
    // Adjacent or overlapping ranges collapse into one.
    if (last && r[0] <= next(last[1])) {
      if (r[1] > last[1]) last[1] = r[1];
    } else {
      out.push([r[0], r[1]]);
    }
  }
  return out;
}

function search<T extends number | bigint>(ranges: Array<[T, T]>, x: T): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [start, end] = ranges[mid]!;
    if (x < start) hi = mid - 1;
    else if (x > end) lo = mid + 1;
    else return true;
  }
  return false;
}
