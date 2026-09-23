import ipaddr from 'ipaddr.js';

export interface ParsedIp {
  /** Canonical string form (IPv4-mapped IPv6 is unwrapped to IPv4). */
  address: string;
  version: 4 | 6;
  /**
   * The /24 (IPv4) or /48 (IPv6) prefix in CIDR notation. Used for subnet velocity and for the
   * client-token IP binding tolerance (§8.4: mobile networks hop addresses within a prefix).
   */
  prefix: string;
}

const PREFIX_BITS = { 4: 24, 6: 48 } as const;

export function parseIp(raw: string): ParsedIp | null {
  if (!ipaddr.isValid(raw.trim())) return null;
  let addr = ipaddr.parse(raw.trim());
  if (addr.kind() === 'ipv6' && (addr as ipaddr.IPv6).isIPv4MappedAddress()) {
    addr = (addr as ipaddr.IPv6).toIPv4Address();
  }
  const version = addr.kind() === 'ipv4' ? 4 : 6;
  const bits = PREFIX_BITS[version];
  return { address: addr.toNormalizedString(), version, prefix: `${networkAddress(addr, bits)}/${bits}` };
}

function networkAddress(addr: ipaddr.IPv4 | ipaddr.IPv6, bits: number): string {
  const bytes = addr.toByteArray();
  for (let i = 0; i < bytes.length; i++) {
    const keep = Math.max(0, Math.min(8, bits - i * 8));
    bytes[i]! &= (0xff << (8 - keep)) & 0xff;
  }
  return ipaddr.fromByteArray(bytes).toNormalizedString();
}

/** Matches an IP against CIDR ranges (tenant allow-lists, reference lists). */
export class CidrSet {
  private readonly ranges: Array<[ipaddr.IPv4 | ipaddr.IPv6, number]> = [];

  constructor(cidrs: Iterable<string> = []) {
    for (const cidr of cidrs) this.add(cidr);
  }

  /** Adds a CIDR (a bare address is treated as /32 or /128). Throws on invalid input. */
  add(cidr: string): void {
    const text = cidr.trim();
    if (text.includes('/')) {
      this.ranges.push(ipaddr.parseCIDR(text));
    } else {
      const addr = ipaddr.parse(text);
      this.ranges.push([addr, addr.kind() === 'ipv4' ? 32 : 128]);
    }
  }

  has(ip: string): boolean {
    const parsed = parseIp(ip);
    if (!parsed) return false;
    const addr = ipaddr.parse(parsed.address);
    return this.ranges.some(([range, bits]) => range.kind() === addr.kind() && addr.match(range, bits));
  }

  get size(): number {
    return this.ranges.length;
  }
}
