/**
 * The `tg_did` device cookie (docs/08-client-token-spec.md §8.9). It must be set by *your* server
 * on *your* domain — a server-set HttpOnly cookie is exempt from Safari's 7-day cap on
 * script-written storage, which is shorter than a trial.
 */
export const DEVICE_COOKIE = 'tg_did';
const MAX_AGE_SECONDS = 34_560_000; // 400 days, the most Chrome honours
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface DeviceCookieOptions {
  /** Default true. Only turn off for plain-http local development. */
  secure?: boolean;
  /** Share across subdomains, e.g. `.example.com`. Must be your own domain, never a CNAME to a third party. */
  domain?: string;
}

/** The exact `Set-Cookie` value, for frameworks the helper doesn't know. */
export function deviceCookieHeader(deviceId: string, opts: DeviceCookieOptions = {}): string {
  return [
    `${DEVICE_COOKIE}=${deviceId}`,
    `Max-Age=${MAX_AGE_SECONDS}`,
    'Path=/',
    ...(opts.domain ? [`Domain=${opts.domain}`] : []),
    ...(opts.secure === false ? [] : ['Secure']),
    'HttpOnly',
    'SameSite=Lax',
  ].join('; ');
}

type AnyResponse = Record<string, unknown>;

/**
 * Sets `tg_did` on a framework response. Works with:
 * Express (`res.cookie`), Fastify (`reply.header`), Node `http.ServerResponse` (`setHeader`),
 * Fetch `Response` / `Headers` (Next.js route handlers, Hono, Remix, …) and Next.js
 * `NextResponse` (`cookies.set`). Invalid or missing ids are ignored — never throws.
 */
export function setDeviceCookie(res: unknown, deviceId: string | null | undefined, opts: DeviceCookieOptions = {}): void {
  if (!deviceId || !UUID.test(deviceId) || !res || typeof res !== 'object') return;
  const header = deviceCookieHeader(deviceId, opts);
  const r = res as AnyResponse;
  try {
    // Next.js NextResponse: typed cookie API.
    const cookies = r.cookies as { set?: (name: string, value: string, o: object) => void } | undefined;
    if (cookies && typeof cookies.set === 'function' && r.headers instanceof Headers) {
      cookies.set(DEVICE_COOKIE, deviceId, {
        maxAge: MAX_AGE_SECONDS,
        path: '/',
        httpOnly: true,
        secure: opts.secure !== false,
        sameSite: 'lax',
        ...(opts.domain && { domain: opts.domain }),
      });
      return;
    }
    // Fetch Response / Headers.
    if (typeof Headers !== 'undefined' && r instanceof Headers) return void r.append('set-cookie', header);
    if (r.headers instanceof Headers) return void r.headers.append('set-cookie', header);
    // Node http.ServerResponse and Express (which extends it): append without clobbering other cookies.
    if (typeof r.getHeader === 'function' && typeof r.setHeader === 'function') {
      const existing = (r.getHeader as (n: string) => unknown)('set-cookie');
      const list = existing === undefined ? [] : Array.isArray(existing) ? existing : [String(existing)];
      (r.setHeader as (n: string, v: string[]) => void)('set-cookie', [...list.filter((c) => !c.startsWith(`${DEVICE_COOKIE}=`)), header]);
      return;
    }
    // Fastify reply.
    if (typeof r.header === 'function') return void (r.header as (n: string, v: string) => void)('set-cookie', header);
  } catch {
    // A cookie helper must never break a signup response.
  }
}

/** Reads `tg_did` from a framework request (Express/Fastify/Node, Fetch `Request`, Next.js). */
export function getDeviceCookie(req: unknown): string | undefined {
  if (!req || typeof req !== 'object') return undefined;
  const r = req as Record<string, unknown>;
  try {
    const cookies = r.cookies as Record<string, unknown> | { get?: (n: string) => unknown } | undefined;
    if (cookies && typeof (cookies as { get?: unknown }).get === 'function') {
      const v = (cookies as { get: (n: string) => unknown }).get(DEVICE_COOKIE);
      const value = typeof v === 'string' ? v : (v as { value?: string } | undefined)?.value;
      if (value) return valid(value);
    } else if (cookies && typeof (cookies as Record<string, unknown>)[DEVICE_COOKIE] === 'string') {
      return valid((cookies as Record<string, string>)[DEVICE_COOKIE]!);
    }
    const header =
      r.headers instanceof Headers ? r.headers.get('cookie') : ((r.headers as Record<string, unknown> | undefined)?.cookie as string | undefined);
    const match = header ? new RegExp(`(?:^|;\\s*)${DEVICE_COOKIE}=([^;]+)`).exec(header) : null;
    return match ? valid(decodeURIComponent(match[1]!)) : undefined;
  } catch {
    return undefined;
  }
}

const valid = (v: string) => (UUID.test(v) ? v : undefined);
