/**
 * Click ids for conversion tracking (CNV-02, plan 12 C4). The click redirect makes one id per
 * click, stores it on the click event and adds it to the landing URL as `adsp_cid`.
 */
import { randomBytes } from 'node:crypto';

import { CLICK_ID_PARAM } from '@adspherio/shared';

export const newClickId = () => randomBytes(16).toString('base64url');

/**
 * The landing URL with `adsp_cid` set (an old value is replaced). The path, other query values and
 * the #fragment stay as they are. A URL that cannot be parsed is returned unchanged.
 */
export function withClickId(landingUrl: string, clickId: string): string {
  try {
    const url = new URL(landingUrl);
    url.searchParams.set(CLICK_ID_PARAM, clickId);
    return url.toString();
  } catch {
    return landingUrl;
  }
}
