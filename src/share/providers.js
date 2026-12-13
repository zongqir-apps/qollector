/**
 * Qollect Share Relay Client
 *
 * Uploads client-side encrypted payloads to an ephemeral E2EE sharing relay.
 */

export const DEFAULT_RELAY_URL = 'https://qollect-share.zongqir.com';

const DEFAULT_RELAY_TIMEOUT_MS = 30_000;

/**
 * Validate a share relay base URL strictly (HTTPS only, no credentials/query/hash).
 * @param {string|null|undefined} endpointUrl
 * @returns {{ base: string, parsedBase: URL }}
 */
export function validateRelayBaseUrl(endpointUrl) {
  const base = (endpointUrl || DEFAULT_RELAY_URL).trim().replace(/\/+$/, '');
  let parsedBase;
  try {
    parsedBase = new URL(base);
  } catch {
    throw new Error('Invalid relay URL');
  }
  if (parsedBase.protocol !== 'https:') {
    throw new Error('Relay URL must use https://');
  }
  if (parsedBase.username || parsedBase.password || parsedBase.search || parsedBase.hash) {
    throw new Error('Relay URL must not include credentials, query parameters, or hash');
  }
  return { base, parsedBase };
}

/**
 * Upload an encrypted payload to the share relay.
 *
 * @param {string|null} endpointUrl - Custom relay endpoint or null for default
 * @param {Object} payload - Encrypted payload from crypto.js
 * @param {{ signal?: AbortSignal, timeoutMs?: number }} [options]
 * @returns {Promise<{ downloadUrl: string, ttlSeconds: number }>}
 */
export async function uploadToRelay(endpointUrl, payload, options = {}) {
  const { base, parsedBase } = validateRelayBaseUrl(endpointUrl);
  const url = `${base}/api/share`;

  const timeoutMs = Number(options?.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_RELAY_TIMEOUT_MS;
  const externalSignal = options?.signal;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  const onExternalAbort = () => controller?.abort();
  if (externalSignal && controller) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timeoutId = controller
    ? setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs)
    : null;

  let json;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Qollect-Client': 'qollect-desktop',
      },
      body: JSON.stringify({
        ciphertext: payload.ciphertext,
        iv: payload.iv,
        type: payload.type || 'text',
        filename: payload.filename || null,
      }),
      signal: controller?.signal,
    });

    // Keep timeout & abort signal armed while reading response body so stalled streams cancel cleanly.
    if (!resp.ok) {
      const errorText = await resp.text();
      throw new Error(`Relay upload failed (${resp.status}): ${errorText.slice(0, 200)}`);
    }

    json = await resp.json();
  } catch (err) {
    if (timedOut) {
      throw new Error(`Relay upload timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    if (timeoutId != null) clearTimeout(timeoutId);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }

  if (!json?.url || typeof json.url !== 'string') {
    throw new Error('Invalid response from relay: missing url');
  }

  let parsedReturnUrl;
  try {
    parsedReturnUrl = new URL(json.url);
  } catch {
    throw new Error('Invalid response from relay: malformed url');
  }
  if (parsedReturnUrl.protocol !== 'https:' || parsedReturnUrl.origin !== parsedBase.origin) {
    throw new Error('Invalid response from relay: untrusted download url origin');
  }
  // Clear any stray fragment returned by relay before attaching E2EE decryption key.
  parsedReturnUrl.hash = '';

  return {
    downloadUrl: `${parsedReturnUrl.href}#${payload.keyB64}`,
    ttlSeconds: json.ttl_seconds || 600,
  };
}
