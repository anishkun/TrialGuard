/**
 * Persistent first-party device identifier (docs/08-client-token-spec.md §8.9, step 1).
 *
 * Written to localStorage *and* a JS cookie on the customer's own domain. Safari caps both at
 * 7 days, which is why the durable copy is the HttpOnly `tg_did` cookie the customer's backend
 * sets from the evaluate response — this script cannot read that one, by design.
 */
const STORAGE_KEY = 'tg_did';
const COOKIE_NAME = 'tg_did_js';
const MAX_AGE_SECONDS = 34_560_000; // 400 days, the most Chrome honours
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface DeviceId {
  id: string;
  /** False when neither localStorage nor cookies could persist the id (→ DEVICE_STORAGE_BLOCKED). */
  storageAvailable: boolean;
}

export function resolveDeviceId(): DeviceId {
  const existing = readStorage() ?? readCookie();
  const id = existing ?? uuidV4();
  writeStorage(id);
  writeCookie(id);
  return { id, storageAvailable: readStorage() === id || readCookie() === id };
}

function readStorage(): string | null {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return v && UUID.test(v) ? v.toLowerCase() : null;
  } catch {
    return null;
  }
}

function writeStorage(id: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Private mode / blocked storage.
  }
}

function readCookie(): string | null {
  try {
    for (const part of document.cookie.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === COOKIE_NAME) {
        const v = decodeURIComponent(rest.join('='));
        return UUID.test(v) ? v.toLowerCase() : null;
      }
    }
  } catch {
    // Cookies disabled or sandboxed iframe.
  }
  return null;
}

function writeCookie(id: string): void {
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${COOKIE_NAME}=${id}; Max-Age=${MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secure}`;
  } catch {
    // Ignore.
  }
}

export function uuidV4(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
