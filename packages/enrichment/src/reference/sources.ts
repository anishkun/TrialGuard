import { parseList } from '../util.ts';

/**
 * Upstream open data (docs/09-data-sources.md, docs/15-architecture.md §15.4). Each dataset merges
 * several sources; a dataset is only replaced if the merged result passes the sanity checks in
 * refresh.ts (§9.9: alert on > 5 % shrinkage or > 25 % growth).
 */
export interface Source {
  name: string;
  url: string;
  licence: string;
  parse: (body: string) => string[];
}

export interface Dataset {
  file: string;
  /** Seconds between refreshes; the worker schedules on this, /health alerts at 2x. */
  refreshSeconds: number;
  sources: Source[];
}

const lines = (body: string) => parseList(body);

const awsRanges = (body: string) => {
  const j = JSON.parse(body) as { prefixes: { ip_prefix: string }[]; ipv6_prefixes: { ipv6_prefix: string }[] };
  return [...j.prefixes.map((p) => p.ip_prefix), ...j.ipv6_prefixes.map((p) => p.ipv6_prefix)];
};

const gcpRanges = (body: string) => {
  const j = JSON.parse(body) as { prefixes: { ipv4Prefix?: string; ipv6Prefix?: string }[] };
  return j.prefixes.flatMap((p) => [p.ipv4Prefix, p.ipv6Prefix].filter((x): x is string => !!x));
};

export const DATASETS = {
  disposable: {
    file: 'disposable-domains.txt',
    refreshSeconds: 24 * 3600,
    sources: [
      {
        name: 'disposable-email-domains',
        url: 'https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf',
        licence: 'CC0-1.0',
        parse: lines,
      },
      {
        name: 'disposable/disposable',
        url: 'https://raw.githubusercontent.com/disposable/disposable-email-domains/master/domains.txt',
        licence: 'MIT',
        parse: lines,
      },
      {
        name: 'mailchecker',
        url: 'https://raw.githubusercontent.com/FGRibreau/mailchecker/master/list.txt',
        licence: 'MIT',
        parse: lines,
      },
    ],
  },
  tor: {
    file: 'tor-exits.txt',
    refreshSeconds: 3600,
    sources: [{ name: 'tor-bulk-exit-list', url: 'https://check.torproject.org/torbulkexitlist', licence: 'public', parse: lines }],
  },
  vpn: {
    file: 'vpn-ranges.txt',
    refreshSeconds: 24 * 3600,
    sources: [
      { name: 'x4bnet-vpn-v4', url: 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv4.txt', licence: 'MIT', parse: lines },
      { name: 'x4bnet-vpn-v6', url: 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv6.txt', licence: 'MIT', parse: lines },
    ],
  },
  datacenter: {
    file: 'datacenter-ranges.txt',
    refreshSeconds: 24 * 3600,
    sources: [
      {
        name: 'x4bnet-datacenter-v4',
        url: 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv4.txt',
        licence: 'MIT',
        parse: lines,
      },
      {
        name: 'x4bnet-datacenter-v6',
        url: 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv6.txt',
        licence: 'MIT',
        parse: lines,
      },
      { name: 'aws', url: 'https://ip-ranges.amazonaws.com/ip-ranges.json', licence: 'public', parse: awsRanges },
      { name: 'gcp', url: 'https://www.gstatic.com/ipranges/cloud.json', licence: 'public', parse: gcpRanges },
    ],
  },
} as const satisfies Record<string, Dataset>;

export type DatasetName = keyof typeof DATASETS;

/**
 * ASN + country MMDB. IPinfo Lite (CC BY-SA 4.0, attribution on the docs site) needs a free
 * account token; without one, ASN and country are simply unknown and dependent rules don't fire.
 */
export const MMDB_FILE = 'asn-country.mmdb';
export const ipinfoLiteUrl = (token: string) => `https://ipinfo.io/data/ipinfo_lite.mmdb?token=${encodeURIComponent(token)}`;
