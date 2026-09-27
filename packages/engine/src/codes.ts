/**
 * Stable reason codes (api/openapi.yaml `ReasonCode`) and the category each belongs to.
 * Categories are structural — they decide caps and the linkage gate — so they live in code,
 * not in the tunable ruleset YAML.
 */

export const CATEGORIES = ['EMAIL', 'NETWORK', 'DEVICE', 'LINKAGE', 'VELOCITY', 'BEHAVIOUR', 'MITIGATING', 'ALLOWLIST'] as const;
export type Category = (typeof CATEGORIES)[number];

export const REASON_CATEGORY = {
  EMAIL_DISPOSABLE: 'EMAIL',
  EMAIL_NO_MX: 'EMAIL',
  EMAIL_DOMAIN_NEW: 'EMAIL',
  EMAIL_PATTERN_SEQUENTIAL: 'EMAIL',
  EMAIL_PLUS_ALIAS: 'EMAIL',
  EMAIL_FREE_PROVIDER: 'EMAIL',
  EMAIL_CORPORATE: 'MITIGATING',

  IP_TOR: 'NETWORK',
  IP_DATACENTER: 'NETWORK',
  IP_VPN_PROXY: 'NETWORK',
  IP_GEO_TZ_MISMATCH: 'NETWORK',
  IP_ASN_SHARED: 'NETWORK',

  DEVICE_HEADLESS: 'DEVICE',
  DEVICE_UA_PLATFORM_MISMATCH: 'DEVICE',
  DEVICE_SDK_ABSENT: 'DEVICE',
  DEVICE_STORAGE_BLOCKED: 'DEVICE',
  DEVICE_ID_CONFLICT: 'DEVICE',

  LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL: 'LINKAGE',
  LINK_PAYMENT_FINGERPRINT_EXPIRED_TRIAL: 'LINKAGE',
  LINK_DEVICE_ID_EXPIRED_TRIAL: 'LINKAGE',
  LINK_PHONE_EXPIRED_TRIAL: 'LINKAGE',
  LINK_RECOVERY_EMAIL_EXPIRED_TRIAL: 'LINKAGE',
  LINK_FINGERPRINT_EXPIRED_TRIAL: 'LINKAGE',
  LINK_DEVICE_BOTH: 'LINKAGE',
  LINK_IP_UA_EXPIRED_TRIAL: 'LINKAGE',
  LINK_MULTI_CATEGORY: 'LINKAGE',
  LINK_IDENTITY_GRADE: 'LINKAGE',
  LINK_COUNT_3PLUS: 'LINKAGE',
  LINK_TO_PAYING_ACCOUNT: 'MITIGATING',

  VELOCITY_DEVICE_24H: 'VELOCITY',
  VELOCITY_IP_1H: 'VELOCITY',
  VELOCITY_SUBNET_24H: 'VELOCITY',
  VELOCITY_EMAIL_DOMAIN_1H: 'VELOCITY',

  BEHAVIOUR_TOKEN_REPLAY: 'BEHAVIOUR',
  BEHAVIOUR_TOKEN_INVALID: 'BEHAVIOUR',
  BEHAVIOUR_TOKEN_IP_MISMATCH: 'BEHAVIOUR',
  BEHAVIOUR_TOKEN_UA_MISMATCH: 'BEHAVIOUR',
  BEHAVIOUR_TOKEN_EXPIRED: 'BEHAVIOUR',
  BEHAVIOUR_FAST_SUBMIT: 'BEHAVIOUR',
  BEHAVIOUR_NO_INTERACTION: 'BEHAVIOUR',

  ALLOWLIST_EMAIL_DOMAIN: 'ALLOWLIST',
  ALLOWLIST_IP_RANGE: 'ALLOWLIST',
} as const satisfies Record<string, Category>;

export type ReasonCode = keyof typeof REASON_CATEGORY;
export const REASON_CODES = Object.keys(REASON_CATEGORY) as ReasonCode[];

/** Codes that carry points from the ruleset. The rest are informational (always 0). */
export const INFORMATIONAL_CODES = [
  'IP_ASN_SHARED',
  'BEHAVIOUR_TOKEN_EXPIRED',
  'ALLOWLIST_EMAIL_DOMAIN',
  'ALLOWLIST_IP_RANGE',
] as const satisfies readonly ReasonCode[];
export type InformationalCode = (typeof INFORMATIONAL_CODES)[number];
export type ScoredCode = Exclude<ReasonCode, InformationalCode>;

export const MESSAGES: Record<ReasonCode, string> = {
  EMAIL_DISPOSABLE: 'Email domain is a disposable / temporary-mail provider',
  EMAIL_NO_MX: 'Email domain has no valid MX record and cannot receive mail',
  EMAIL_DOMAIN_NEW: 'Email domain was registered very recently',
  EMAIL_PATTERN_SEQUENTIAL: 'Email local part is a numbered variant of a prior signup (e.g. alice1, alice2)',
  EMAIL_PLUS_ALIAS: 'Email uses plus-addressing',
  EMAIL_FREE_PROVIDER: 'Email is on a free consumer provider',
  EMAIL_CORPORATE: 'Email is on an established corporate domain with valid MX',

  IP_TOR: 'IP address is a Tor exit node',
  IP_DATACENTER: 'IP address belongs to a hosting / cloud provider',
  IP_VPN_PROXY: 'IP address is a commercial VPN or proxy',
  IP_GEO_TZ_MISMATCH: "IP country does not match the browser's timezone",
  IP_ASN_SHARED: 'IP is on a shared network (mobile carrier or education); IP-based evidence discounted',

  DEVICE_HEADLESS: 'Browser automation / headless browser detected',
  DEVICE_UA_PLATFORM_MISMATCH: 'User-agent and platform report different operating systems',
  DEVICE_SDK_ABSENT: 'Browser SDK did not run (no valid client token)',
  DEVICE_STORAGE_BLOCKED: 'Browser blocked storage of the device identifier',
  DEVICE_ID_CONFLICT: 'Device identifier in browser storage differs from the server-set cookie',

  LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL: 'Normalised email matches a prior trial',
  LINK_PAYMENT_FINGERPRINT_EXPIRED_TRIAL: 'Payment method matches a prior trial',
  LINK_DEVICE_ID_EXPIRED_TRIAL: 'Persistent device identifier seen on a prior trial',
  LINK_PHONE_EXPIRED_TRIAL: 'Phone number matches a prior trial',
  LINK_RECOVERY_EMAIL_EXPIRED_TRIAL: 'Recovery email matches a prior trial',
  LINK_FINGERPRINT_EXPIRED_TRIAL: 'Browser fingerprint seen on a prior trial',
  LINK_DEVICE_BOTH: 'Device identifier and fingerprint both match the same prior trial (counted once as one device)',
  LINK_IP_UA_EXPIRED_TRIAL: 'IP address and user-agent match a prior trial',
  LINK_MULTI_CATEGORY: 'Two or more independent identifier categories link to the same prior signup',
  LINK_IDENTITY_GRADE:
    'An identity-grade identifier (email, phone, recovery email or payment method) links to a prior expired trial',
  LINK_COUNT_3PLUS: 'This is at least the third trial linked to the same person',
  LINK_TO_PAYING_ACCOUNT: 'Links to an existing paying account (likely a second workspace, not abuse)',

  VELOCITY_DEVICE_24H: 'Several signups from this device in the last 24 hours',
  VELOCITY_IP_1H: 'Several signups from this IP address in the last hour',
  VELOCITY_SUBNET_24H: 'Many signups from this hosting subnet in the last 24 hours',
  VELOCITY_EMAIL_DOMAIN_1H: 'Many signups from this email domain in the last hour',

  BEHAVIOUR_TOKEN_REPLAY: 'Client token was already used by a previous evaluation',
  BEHAVIOUR_TOKEN_INVALID: 'Client token is forged, malformed or belongs to another account',
  BEHAVIOUR_TOKEN_IP_MISMATCH: 'Client token was issued to a different IP address',
  BEHAVIOUR_TOKEN_UA_MISMATCH: 'Client token was issued to a different browser',
  BEHAVIOUR_TOKEN_EXPIRED: 'Client token had expired; evaluated as if the SDK had not run',
  BEHAVIOUR_FAST_SUBMIT: 'Form was submitted faster than a human typically can',
  BEHAVIOUR_NO_INTERACTION: 'No pointer or keyboard interaction before submit',

  ALLOWLIST_EMAIL_DOMAIN: 'Email domain is on your allow-list; scoring skipped',
  ALLOWLIST_IP_RANGE: 'IP address is in an allow-listed range; IP-based rules skipped',
};
