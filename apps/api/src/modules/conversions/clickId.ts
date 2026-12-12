/**
 * Click ids for conversion tracking (CNV-02, plan 12 C4). The click redirect gives each impression
 * one id, stores it on the click event and adds it to the landing URL as `adsp_cid`.
 */
import { randomBytes } from 'node:crypto';

import { CLICK_ID_PARAM } from '@adspherio/shared';

import { blindIndex } from '@/lib/crypto';

/** A random click id (22 base64url characters, 128 bits). */
export const newClickId = () => randomBytes(16).toString('base64url');

/**
 * The click id of an impression (review L2). Every click on the same impression gets the same id,
 * so a repeat click (which the event processor drops as a duplicate) still lands with the id of
 * the stored click. It is a keyed hash (server key), so it cannot be worked out from the
 * impression id: 22 base64url characters, 132 bits.
 */
export const clickIdForImpression = (impressionId: string) =>
  blindIndex('click-id', impressionId).slice(0, 22);

/** The name of one `name=value` part of a query string, decoded; the raw part when it is broken. */
function paramName(part: string): string {
  const raw = part.split('=', 1)[0] ?? '';
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    return raw;
  }
}

/**
 * The landing URL with `adsp_cid` set (an old value is replaced). The rest of the URL is kept
 * exactly as written: the query is not decoded and encoded again (that would turn `%20` into `+`
 * and break signed affiliate links), and the #fragment stays. A URL that cannot be parsed is
 * returned unchanged.
 */
export function withClickId(landingUrl: string, clickId: string): string {
  try {
    new URL(landingUrl);
  } catch {
    return landingUrl;
  }
  const hashAt = landingUrl.indexOf('#');
  const beforeHash = hashAt === -1 ? landingUrl : landingUrl.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : landingUrl.slice(hashAt);
  const queryAt = beforeHash.indexOf('?');
  const base = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const query = queryAt === -1 ? '' : beforeHash.slice(queryAt + 1);
  const parts = query
    .split('&')
    .filter((part) => part !== '' && paramName(part) !== CLICK_ID_PARAM);
  parts.push(`${CLICK_ID_PARAM}=${encodeURIComponent(clickId)}`);
  return `${base}?${parts.join('&')}${hash}`;
}
