/**
 * Adspherio conversion script (CNV-02, plan 12 C7), for the advertiser's own website:
 *   <script async src="https://cdn.adspherio.com/conv.js"></script>
 *   <script>window.adsp=window.adsp||function(){(adsp.q=adsp.q||[]).push(arguments)}</script>
 * and on the "thank you" page:
 *   <script>adsp('convert', { goal: 'GOAL_KEY', value: 999, orderId: 'A-1001' })</script>
 *
 * On every page it keeps the ad click id (`adsp_cid` in the landing URL) in a first-party cookie on
 * the advertiser's own domain, so the conversion can be linked to the click a few pages later.
 * No third-party cookies, no personal data. Never throws into the page.
 */
import { serverOrigin } from './util';

const PARAM = 'adsp_cid';
const COOKIE = '_adsp_cid';
/** The server applies the real click window (default 7 days); the cookie only needs to outlive it. */
const COOKIE_DAYS = 30;
const ID = /^[A-Za-z0-9_-]{16,32}$/;

interface ConvertOptions {
  goal?: unknown;
  value?: unknown;
  orderId?: unknown;
}
type Command = [string, ConvertOptions?];
type AdspFn = ((...args: Command) => void) & { q?: Command[]; loaded?: boolean };

/** Reads `adsp_cid` from the URL and stores it; returns the stored id. */
export function rememberClickId(win: Window = window): string | undefined {
  let fromUrl: string | null;
  try {
    fromUrl = new URLSearchParams(win.location.search).get(PARAM);
  } catch {
    fromUrl = null;
  }
  if (fromUrl && ID.test(fromUrl)) {
    const secure = win.location.protocol === 'https:' ? '; Secure' : '';
    win.document.cookie = `${COOKIE}=${fromUrl}; Max-Age=${(COOKIE_DAYS * 86_400).toString()}; Path=/; SameSite=Lax${secure}`;
    return fromUrl;
  }
  const match = new RegExp(`(?:^|; )${COOKIE}=([^;]+)`).exec(win.document.cookie);
  return match?.[1] && ID.test(match[1]) ? match[1] : undefined;
}

/** The call body: goal key, click id, value (rupees), order id. Invalid parts are left out. */
export function conversionBody(
  options: ConvertOptions,
  clickId: string | undefined,
): Record<string, unknown> | null {
  const goal = typeof options.goal === 'string' ? options.goal.trim() : '';
  if (!ID.test(goal)) return null;
  const body: Record<string, unknown> = { g: goal };
  if (clickId) body.c = clickId;
  const value = typeof options.value === 'string' ? Number(options.value) : options.value;
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) body.v = value;
  if (
    (typeof options.orderId === 'string' || typeof options.orderId === 'number') &&
    String(options.orderId).trim()
  )
    body.o = String(options.orderId).trim().slice(0, 100);
  return body;
}

function send(origin: string, body: Record<string, unknown>): void {
  const url = `${origin}/ad/v1/conv`;
  const data = JSON.stringify(body);
  // text/plain: no CORS preflight. sendBeacon survives the page closing.
  const blob = new Blob([data], { type: 'text/plain' });
  if (navigator.sendBeacon?.(url, blob)) return;
  void fetch(url, { method: 'POST', body: data, keepalive: true, credentials: 'omit' }).catch(
    () => undefined,
  );
}

function start(): void {
  const win = window as Window & { adsp?: AdspFn };
  const script =
    (document.currentScript as HTMLScriptElement | null) ??
    document.querySelector<HTMLScriptElement>('script[src*="conv.js"]');
  const origin = serverOrigin(script);
  const clickId = rememberClickId(win);

  const run = (...args: Command) => {
    try {
      const [command, options] = args;
      if (command !== 'convert' || !options) return;
      const body = conversionBody(options, clickId);
      if (body) send(origin, body);
    } catch {
      // Never break the advertiser's page.
    }
  };
  const queued = win.adsp?.q ?? [];
  const adsp: AdspFn = (...args: Command) => run(...args);
  adsp.loaded = true;
  win.adsp = adsp;
  for (const args of queued) run(...args);
}

try {
  if (typeof window !== 'undefined' && !(window as Window & { adsp?: AdspFn }).adsp?.loaded)
    start();
} catch {
  // Never break the advertiser's page.
}
