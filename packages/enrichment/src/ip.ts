import type { Reader, Response } from 'maxmind';
import type { IpRangeSet } from './ip-ranges.ts';
import { withTimeout, type Cache } from './util.ts';

export type AsnClass = 'isp' | 'mobile_carrier' | 'education' | 'hosting' | 'business' | 'unknown';
export type IpClass = 'residential' | 'mobile' | 'datacenter' | 'vpn' | 'proxy' | 'tor' | 'unknown';

/** Raw classifications only — no third-party "risk score" (docs/09-data-sources.md §9.1). */
export interface IpIntel {
  asn: number | null;
  asnOrg: string | null;
  asnClass: AsnClass;
  country: string | null;
  tor: boolean | null;
  datacenter: boolean | null;
  vpnProxy: boolean | null;
}

export interface IpIntelProvider {
  lookup(ip: string): Promise<IpIntel>;
}

export function ipClassOf(intel: IpIntel): IpClass {
  if (intel.tor) return 'tor';
  if (intel.vpnProxy) return 'vpn';
  if (intel.datacenter) return 'datacenter';
  if (intel.asnClass === 'mobile_carrier') return 'mobile';
  if (intel.asnClass === 'isp' || intel.asnClass === 'education' || intel.asnClass === 'business') return 'residential';
  return 'unknown';
}

/** ASN-name heuristics for `IP_ASN_SHARED` (CGNAT / campus) and hosting (§9.1 "ASN type heuristics"). */
const ASN_PATTERNS: ReadonlyArray<readonly [AsnClass, RegExp]> = [
  ['education', /\b(universit|college|school|academ|educat|research and education|\bren\b|jisc|internet2|dfn|renater|geant|aarnet)/i],
  ['mobile_carrier', /\b(mobile|wireless|cellular|t-mobile|vodafone|verizon wireless|at&t mobility|telefonica moviles|airtel|jio|orange mobile|o2|ee limited|three|3 uk|tele2|lte|5g)\b/i],
  ['hosting', /\b(hosting|host|cloud|server|data ?cent(er|re)|colo|vps|dedicated|amazon|aws|google cloud|microsoft|azure|digitalocean|hetzner|ovh|linode|akamai|vultr|contabo|oracle|alibaba|tencent|scaleway|leaseweb|choopa)\b/i],
  ['isp', /\b(telecom|communications|broadband|cable|internet|comcast|charter|spectrum|cox|telekom|bt |virgin|sky|fibre|fiber|dsl|net(work)?s?)\b/i],
];

export function classifyAsn(org: string | null): AsnClass {
  if (!org) return 'unknown';
  for (const [cls, re] of ASN_PATTERNS) if (re.test(org)) return cls;
  return 'business';
}

/** MMDB record shapes we understand: IPinfo Lite, and MaxMind GeoLite2 ASN / Country. */
interface MmdbRecord {
  asn?: string;
  as_name?: string;
  country_code?: string;
  autonomous_system_number?: number;
  autonomous_system_organization?: string;
  country?: { iso_code?: string } | string;
}

export interface LocalIpData {
  tor: ReadonlySet<string>;
  /** VPN ranges (X4BNet `vpn`). */
  vpn: IpRangeSet;
  /** Non-eyeball ranges (X4BNet `datacenter`, cloud providers' published ranges). */
  datacenter: IpRangeSet;
  /** ASN + country database (IPinfo Lite or GeoLite2). Optional: without it ASN/country are unknown. */
  mmdb?: Reader<Response> | null;
}

/**
 * Open-data IP intelligence, entirely in-process (microseconds, no network). This covers Tor,
 * datacenters and known VPN ranges; the paid vendor (§9.1 bake-off) layers on top via
 * {@link LayeredIpIntel}.
 */
export class LocalIpIntel implements IpIntelProvider {
  constructor(private readonly data: LocalIpData) {}

  async lookup(ip: string): Promise<IpIntel> {
    const rec = (this.data.mmdb?.get(ip) ?? null) as MmdbRecord | null;
    const asnRaw = rec?.autonomous_system_number ?? (rec?.asn ? Number(rec.asn.replace(/^AS/i, '')) : null);
    const asnOrg = rec?.autonomous_system_organization ?? rec?.as_name ?? null;
    const country =
      rec?.country_code ?? (typeof rec?.country === 'object' ? rec.country.iso_code : undefined) ?? null;
    const tor = this.data.tor.has(ip);
    const datacenter = this.data.datacenter.has(ip);
    // X4BNet's VPN list also contains Tor exits; Tor is reported once, as Tor.
    const vpn = !tor && this.data.vpn.has(ip);
    let asnClass = classifyAsn(asnOrg);
    if (datacenter && asnClass !== 'education') asnClass = 'hosting';
    return {
      asn: Number.isFinite(asnRaw) ? asnRaw : null,
      asnOrg,
      asnClass,
      country: country ? country.toUpperCase() : null,
      tor,
      // The X4BNet datacenter list includes VPN egress; report VPNs as VPN, not datacenter.
      datacenter: datacenter && !vpn && !tor,
      vpnProxy: vpn,
    };
  }
}

/**
 * Local open data first, then the paid vendor for VPN/proxy classification, cached 24 h with a
 * hard timeout (§9.1 "Caching" / "Degradation"). A vendor failure leaves the open-data answer.
 */
export class LayeredIpIntel implements IpIntelProvider {
  constructor(
    private readonly local: IpIntelProvider,
    private readonly vendor: IpIntelProvider | null,
    private readonly cache: Cache,
    private readonly vendorTimeoutMs = 150,
  ) {}

  async lookup(ip: string): Promise<IpIntel> {
    const local = await this.local.lookup(ip);
    if (!this.vendor) return local;

    const key = `ipv:${ip}`;
    let vendor = await this.cache.get<IpIntel | 'error'>(key);
    if (vendor === undefined) {
      const fetched = await withTimeout(this.vendor.lookup(ip), this.vendorTimeoutMs);
      vendor = fetched ?? 'error';
      // Negative-cache failures for 5 min so an outage doesn't hammer the vendor.
      await this.cache.set(key, vendor, fetched ? 24 * 3600 : 300);
    }
    if (vendor === 'error') return local;
    return {
      asn: vendor.asn ?? local.asn,
      asnOrg: vendor.asnOrg ?? local.asnOrg,
      asnClass: vendor.asnClass !== 'unknown' ? vendor.asnClass : local.asnClass,
      country: vendor.country ?? local.country,
      tor: local.tor || vendor.tor === true,
      datacenter: vendor.datacenter ?? local.datacenter,
      vpnProxy: local.vpnProxy || vendor.vpnProxy === true,
    };
  }
}
