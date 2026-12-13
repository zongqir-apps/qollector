/**
 * cURL command detection, parsing, formatting, and code generation utilities.
 */

/**
 * Checks if the given text looks like a cURL command.
 * @param {string} text
 * @returns {boolean}
 */
export function isCurlCommand(text) {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  // Match `curl ` / `/usr/bin/curl ` / `curl.exe ` (with arguments) optionally preceded by env assignments
  return /^(?:[A-Za-z_][\w]*=\S+\s+)*(?:[^\s"']*[\\/])?curl(?:\.exe)?\s+\S/i.test(trimmed);
}

const CMD_ESCAPE_CHARS = new Set(['"', '&', '|', '<', '>', '^', '%', '{', '}', '\\', ' ', '!', ';', '=', '(', ')']);

const FLAGS_WITH_VALUE = new Set([
  '-o', '--output',
  '-x', '--proxy',
  '-U', '--proxy-user',
  '--connect-timeout',
  '-m', '--max-time',
  '--max-redirs',
  '--cacert',
  '--capath',
  '--cert',
  '--key',
  '--resolve',
  '--interface',
  '-c', '--cookie-jar',
  '-w', '--write-out',
  '-F', '--form', '--form-string',
  '-T', '--upload-file',
  '-K', '--config',
  '--retry', '--retry-delay', '--retry-max-time',
  '--limit-rate',
  '--ciphers', '--tls-max', '--pinnedpubkey',
  '-E', '--engine',
  '-D', '--dump-header',
  '--unix-socket',
  '--noproxy',
]);

function decodeAnsiCEscape(source, index) {
  const ch = source[index];
  switch (ch) {
    case 'n': return { value: '\n', nextIndex: index };
    case 'r': return { value: '\r', nextIndex: index };
    case 't': return { value: '\t', nextIndex: index };
    case 'b': return { value: '\b', nextIndex: index };
    case 'f': return { value: '\f', nextIndex: index };
    case 'v': return { value: '\v', nextIndex: index };
    case '\\': return { value: '\\', nextIndex: index };
    case '\'': return { value: '\'', nextIndex: index };
    case '"': return { value: '"', nextIndex: index };
    case 'x': {
      const hex = source.slice(index + 1, index + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        return { value: String.fromCharCode(parseInt(hex, 16)), nextIndex: index + 2 };
      }
      return { value: 'x', nextIndex: index };
    }
    case 'u': {
      const hex = source.slice(index + 1, index + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        return { value: String.fromCharCode(parseInt(hex, 16)), nextIndex: index + 4 };
      }
      return { value: 'u', nextIndex: index };
    }
    default:
      return { value: ch, nextIndex: index };
  }
}

function encodeBase64Utf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof globalThis.btoa === 'function') {
    return globalThis.btoa(binary);
  }
  throw new Error('Base64 encoder unavailable');
}

/**
 * Tokenizes a shell command string, respecting single/double quotes,
 * bash ANSI-C `$'...'` quotes, line continuations (\ and ^), and cmd/bash escapes.
 * @param {string} commandText
 * @returns {string[]}
 */
export function tokenizeShellCommand(commandText) {
  if (!commandText) return [];

  const isCmdStyle = /\^\r?\n|\^"|\^\\\^"/.test(commandText);
  const normalized = commandText;

  const tokens = [];
  let currentToken = '';
  let hasToken = false;
  let inSingleQuote = false;
  let inAnsiCQuote = false;
  let inDoubleQuote = false;
  let isEscaped = false;

  for (let i = 0; i < normalized.length; i++) {
    const char = normalized[i];

    if (isEscaped) {
      if (inAnsiCQuote) {
        const decoded = decodeAnsiCEscape(normalized, i);
        currentToken += decoded.value;
        i = decoded.nextIndex;
      } else if (char === '\r' && normalized[i + 1] === '\n') {
        // Line continuation `\\\r\n` outside single quotes: drop continuation cleanly
        i += 1;
        isEscaped = false;
        continue;
      } else if (char === '\n') {
        // Line continuation `\\\n` outside single quotes: drop continuation cleanly
        isEscaped = false;
        continue;
      } else if (isCmdStyle && char === '^' && normalized[i + 1] === '"') {
        // Windows cmd escaped quote sequence `\^"` -> literal `"`
        currentToken += '"';
        i += 1;
      } else if (inDoubleQuote && !isCmdStyle && !['"', '\\', '$', '`'].includes(char)) {
        // In POSIX/Bash double quotes, backslash only escapes `"`, `\`, `$`, and `` ` ``;
        // preserve `\` literally before other characters (e.g. `\d`, `\w`, `\n`).
        currentToken += `\\${char}`;
      } else {
        currentToken += char;
      }
      hasToken = true;
      isEscaped = false;
      continue;
    }

    if (inAnsiCQuote) {
      if (char === '\\') {
        isEscaped = true;
        continue;
      }
      if (char === '\'') {
        inAnsiCQuote = false;
        continue;
      }
      currentToken += char;
      hasToken = true;
      continue;
    }

    if (char === '\\' && !inSingleQuote) {
      isEscaped = true;
      continue;
    }

    // Windows cmd caret line continuations & escapes (Chrome "Copy as cURL (cmd)"):
    // Only apply when the command actually uses Windows cmd escaping so Bash strings
    // containing literal `^` (regexes, headers, JSON) are never corrupted.
    if (isCmdStyle && char === '^' && !inSingleQuote && i + 1 < normalized.length) {
      if (normalized[i + 1] === '\r' && normalized[i + 2] === '\n') {
        i += 2;
        continue;
      }
      if (normalized[i + 1] === '\n') {
        i += 1;
        continue;
      }
      if (
        normalized[i + 1] === '\\'
        && normalized[i + 2] === '^'
        && normalized[i + 3] === '"'
      ) {
        currentToken += '"';
        hasToken = true;
        i += 3;
        continue;
      }
      if (normalized[i + 1] === '"') {
        inDoubleQuote = !inDoubleQuote;
        hasToken = true;
        i += 1;
        continue;
      }
      if (CMD_ESCAPE_CHARS.has(normalized[i + 1])) {
        currentToken += normalized[i + 1];
        hasToken = true;
        i += 1;
        continue;
      }
    }

    // Bash ANSI-C quoting: $'...'
    if (
      char === '$'
      && !inSingleQuote
      && !inDoubleQuote
      && normalized[i + 1] === '\''
    ) {
      inAnsiCQuote = true;
      hasToken = true;
      i += 1;
      continue;
    }

    if (char === '\'' && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote;
      hasToken = true;
      continue;
    }

    if (char === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
      hasToken = true;
      continue;
    }

    if (/\s/.test(char) && !inSingleQuote && !inDoubleQuote) {
      if (hasToken) {
        tokens.push(currentToken);
        currentToken = '';
        hasToken = false;
      }
      continue;
    }

    currentToken += char;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(currentToken);
  }

  return tokens;
}

/**
 * Parses a cURL command into structured request components.
 * @param {string} curlText
 * @returns {object|null}
 */
export function parseCurl(curlText) {
  if (!isCurlCommand(curlText)) return null;

  const tokens = tokenizeShellCommand(curlText);
  if (tokens.length === 0) return null;

  // Skip leading env assignments (e.g. FOO=bar) and find the curl executable token
  let startIndex = 0;
  while (startIndex < tokens.length) {
    const tok = tokens[startIndex];
    if (/^[A-Za-z_]\w*=/.test(tok)) {
      startIndex++;
      continue;
    }
    if (/(?:^|[\\/])curl(?:\.exe)?$/i.test(tok)) {
      break;
    }
    startIndex++;
  }
  if (startIndex >= tokens.length) return null;
  const args = tokens.slice(startIndex + 1);

  let method = '';
  let forceGet = false;
  let forceHead = false;
  let usedJsonFlag = false;
  let url = '';
  const headers = [];
  const bodyParts = [];
  let userAuth = '';
  let userAgent = '';
  let referer = '';
  const cookieParts = [];
  const positionalTokens = [];

  const pushHeaderFromString = (headerStr) => {
    const colonIdx = headerStr.indexOf(':');
    if (colonIdx > 0) {
      const name = headerStr.slice(0, colonIdx).trim();
      const value = headerStr.slice(colonIdx + 1).trim();
      headers.push({ name, value });
    }
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === '--') {
      for (let j = i + 1; j < args.length; j += 1) {
        positionalTokens.push(args[j]);
        if (!url) url = args[j];
      }
      break;
    }

    if (arg === '-X' || arg === '--request') {
      if (i + 1 < args.length) {
        method = args[++i].toUpperCase();
      }
    } else if (arg.startsWith('--request=')) {
      method = arg.slice('--request='.length).toUpperCase();
    } else if (arg.startsWith('-X') && arg.length > 2) {
      method = arg.slice(2).toUpperCase();
    } else if (arg === '-H' || arg === '--header') {
      if (i + 1 < args.length) {
        pushHeaderFromString(args[++i]);
      }
    } else if (arg.startsWith('--header=')) {
      pushHeaderFromString(arg.slice('--header='.length));
    } else if (arg.startsWith('-H') && arg.length > 2) {
      pushHeaderFromString(arg.slice(2));
    } else if (
      arg === '-d' ||
      arg === '--data' ||
      arg === '--data-raw' ||
      arg === '--data-binary' ||
      arg === '--data-ascii' ||
      arg === '--data-urlencode'
    ) {
      if (i + 1 < args.length) {
        bodyParts.push(args[++i]);
      }
    } else if (/^--data(?:-(?:raw|binary|ascii|urlencode))?=/.test(arg)) {
      const eqIdx = arg.indexOf('=');
      bodyParts.push(arg.slice(eqIdx + 1));
    } else if (arg.startsWith('-d') && arg.length > 2) {
      bodyParts.push(arg.slice(2));
    } else if (arg === '-u' || arg === '--user') {
      if (i + 1 < args.length) {
        userAuth = args[++i];
      }
    } else if (arg.startsWith('--user=')) {
      userAuth = arg.slice('--user='.length);
    } else if (arg.startsWith('-u') && arg.length > 2) {
      userAuth = arg.slice(2);
    } else if (arg === '-A' || arg === '--user-agent') {
      if (i + 1 < args.length) {
        userAgent = args[++i];
      }
    } else if (arg.startsWith('--user-agent=')) {
      userAgent = arg.slice('--user-agent='.length);
    } else if (arg.startsWith('-A') && arg.length > 2) {
      userAgent = arg.slice(2);
    } else if (arg === '-e' || arg === '--referer') {
      if (i + 1 < args.length) {
        referer = args[++i];
      }
    } else if (arg.startsWith('--referer=')) {
      referer = arg.slice('--referer='.length);
    } else if (arg.startsWith('-e') && arg.length > 2) {
      referer = arg.slice(2);
    } else if (arg === '-b' || arg === '--cookie') {
      if (i + 1 < args.length) {
        const nextCookie = args[++i].trim();
        if (nextCookie) cookieParts.push(nextCookie);
      }
    } else if (arg.startsWith('--cookie=')) {
      const nextCookie = arg.slice('--cookie='.length).trim();
      if (nextCookie) cookieParts.push(nextCookie);
    } else if (arg.startsWith('-b') && arg.length > 2) {
      const nextCookie = arg.slice(2).trim();
      if (nextCookie) cookieParts.push(nextCookie);
    } else if (arg === '-G' || arg === '--get') {
      forceGet = true;
    } else if (arg === '-I' || arg === '--head') {
      forceHead = true;
    } else if (arg === '--json') {
      usedJsonFlag = true;
      if (i + 1 < args.length) {
        bodyParts.push(args[++i]);
      }
    } else if (arg.startsWith('--json=')) {
      usedJsonFlag = true;
      bodyParts.push(arg.slice('--json='.length));
    } else if (arg === '--url') {
      if (i + 1 < args.length) {
        url = args[++i];
      }
    } else if (arg.startsWith('--url=')) {
      url = arg.slice('--url='.length);
    } else if (FLAGS_WITH_VALUE.has(arg)) {
      // Skip value belonging to a non-URL option (e.g. -o out.json, -x proxy:8080)
      if (i + 1 < args.length) {
        i += 1;
      }
    } else if (!arg.startsWith('-')) {
      positionalTokens.push(arg);
      if (
        !url
        && (/^https?:\/\//i.test(arg) || arg.includes('.') || /^localhost(?::\d+)?(?:\/|$)/i.test(arg))
      ) {
        url = arg;
      }
    }
  }

  if (!url) {
    // Fallback: look for first positional token containing http(s)
    const candidate = positionalTokens.find(a => /^https?:\/\//i.test(a)) || positionalTokens[0];
    if (candidate) {
      url = candidate;
    }
  }

  if (!url) return null;

  // Handle User-Agent / Referer flags if not already explicitly provided via -H
  if (userAgent && !headers.some(h => h.name.toLowerCase() === 'user-agent')) {
    headers.push({ name: 'User-Agent', value: userAgent });
  }
  if (referer && !headers.some(h => h.name.toLowerCase() === 'referer')) {
    headers.push({ name: 'Referer', value: referer });
  }

  // Handle Basic Auth if -u was provided (UTF-8 safe)
  if (userAuth && !headers.some(h => h.name.toLowerCase() === 'authorization')) {
    try {
      const encoded = encodeBase64Utf8(userAuth);
      headers.push({ name: 'Authorization', value: `Basic ${encoded}` });
    } catch {
      // ignore base64 encoding error
    }
  }

  if (usedJsonFlag) {
    if (!headers.some((h) => h.name.toLowerCase() === 'content-type')) {
      headers.push({ name: 'Content-Type', value: 'application/json' });
    }
    if (!headers.some((h) => h.name.toLowerCase() === 'accept')) {
      headers.push({ name: 'Accept', value: 'application/json' });
    }
  }

  // Determine HTTP Method
  if (!method) {
    if (forceHead) {
      method = 'HEAD';
    } else if (forceGet) {
      method = 'GET';
    } else {
      method = bodyParts.length > 0 ? 'POST' : 'GET';
    }
  }

  const rawBody = forceGet ? '' : bodyParts.join('&');
  const getQueryExtra = forceGet && bodyParts.length > 0 ? bodyParts.join('&') : '';

  // Check if body is structured JSON (object or array)
  let isJsonBody = false;
  let formattedJsonBody = null;
  if (rawBody) {
    try {
      const parsedJson = JSON.parse(rawBody);
      if (parsedJson !== null && typeof parsedJson === 'object') {
        isJsonBody = true;
        formattedJsonBody = JSON.stringify(parsedJson, null, 2);
      }
    } catch {
      isJsonBody = false;
    }
  }

  // Parse URL details (check explicit scheme BEFORE `new URL()` so `localhost:8080/api`
  // and `api.example.com:8080/v1` aren't misread as URI schemes)
  let host = '';
  let pathname = '';
  let origin = '';
  const queryParams = [];
  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url);
  if (!hasExplicitScheme) {
    const isLocalHost = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:\/|\?|#|$)/i.test(url);
    url = `${isLocalHost ? 'http' : 'https'}://${url}`;
  }
  if (getQueryExtra) {
    url += (url.includes('?') ? '&' : '?') + getQueryExtra;
  }

  try {
    const parsedUrl = new URL(url);
    host = parsedUrl.host;
    pathname = parsedUrl.pathname;
    origin = parsedUrl.origin;
    parsedUrl.searchParams.forEach((val, key) => {
      queryParams.push({ key, value: val });
    });
  } catch {
    host = url.split('/')[0] || '';
    pathname = url.slice(host.length) || '/';
  }

  // Extract Bearer token if present
  let bearerToken = null;
  const authHeader = headers.find(h => h.name.toLowerCase() === 'authorization');
  if (authHeader && authHeader.value) {
    const match = authHeader.value.match(/^Bearer\s+(.+)$/i);
    if (match) {
      bearerToken = match[1].trim();
    }
  }

  // Extract Cookie and ensure -b/--cookie flags are materialized into headers
  // so the runner, clean cURL, fetch(), and Python code all forward cookies.
  const cookieStr = cookieParts.join('; ').trim();
  const existingCookieHeader = headers.find(h => h.name.toLowerCase() === 'cookie');
  if (cookieStr) {
    if (existingCookieHeader) {
      existingCookieHeader.value = existingCookieHeader.value
        ? `${existingCookieHeader.value}; ${cookieStr}`
        : cookieStr;
    } else {
      headers.push({ name: 'Cookie', value: cookieStr });
    }
  }
  const finalCookieHeader = headers.find(h => h.name.toLowerCase() === 'cookie');
  const cookie = finalCookieHeader?.value ? finalCookieHeader.value.trim() : null;

  return {
    raw: curlText,
    method,
    url,
    host,
    pathname,
    origin,
    queryParams,
    headers,
    rawBody,
    formattedJsonBody,
    isJsonBody,
    bearerToken,
    cookie,
  };
}

const shellSingleQuote = (value) => (
  `'${String(value ?? '').replace(/'/g, "'\\''")}'`
);

const toPythonLiteral = (value, indent = 0) => {
  if (value === null || value === undefined) return 'None';
  if (value === true) return 'True';
  if (value === false) return 'False';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : 'None';
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  const pad = ' '.repeat(indent);
  const childPad = ' '.repeat(indent + 2);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((item) => `${childPad}${toPythonLiteral(item, indent + 2)}`);
    return `[\n${items.join(',\n')}\n${pad}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 0) return '{}';
    const props = entries.map(
      ([k, v]) => `${childPad}${JSON.stringify(k)}: ${toPythonLiteral(v, indent + 2)}`,
    );
    return `{\n${props.join(',\n')}\n${pad}}`;
  }
  return JSON.stringify(String(value));
};

/**
 * Formats a parsed cURL object into a clean, multi-line cURL command.
 * @param {object} parsed
 * @returns {string}
 */
export function formatAsCleanCurl(parsed) {
  if (!parsed || !parsed.url) return '';

  const rawMethod = String(parsed.method || 'GET').trim().toUpperCase() || 'GET';
  const safeMethodToken = /^[A-Z][A-Z0-9_-]*$/.test(rawMethod)
    ? rawMethod
    : shellSingleQuote(rawMethod);
  const lines = [`curl -X ${safeMethodToken} ${shellSingleQuote(parsed.url)}`];

  if (Array.isArray(parsed.headers)) {
    parsed.headers.forEach(h => {
      if (h.name && h.value) {
        lines.push(`  -H ${shellSingleQuote(`${h.name}: ${h.value}`)}`);
      }
    });
  }

  if (parsed.rawBody) {
    lines.push(`  --data-raw ${shellSingleQuote(parsed.rawBody)}`);
  }

  return lines.join(' \\\n');
}

/**
 * Generates JavaScript fetch() code from parsed cURL.
 * @param {object} parsed
 * @returns {string}
 */
export function generateFetchCode(parsed) {
  if (!parsed || !parsed.url) return '';

  const options = {
    method: parsed.method || 'GET',
  };

  if (parsed.headers && parsed.headers.length > 0) {
    options.headers = {};
    parsed.headers.forEach(h => {
      if (Object.prototype.hasOwnProperty.call(options.headers, h.name)) {
        const sep = h.name.toLowerCase() === 'cookie' ? '; ' : ', ';
        options.headers[h.name] = `${options.headers[h.name]}${sep}${h.value}`;
      } else {
        options.headers[h.name] = h.value;
      }
    });
  }

  if (parsed.rawBody && !['GET', 'HEAD'].includes(parsed.method)) {
    options.body = parsed.rawBody;
  }

  const optionsStr = JSON.stringify(options, null, 2);

  return `fetch(${JSON.stringify(parsed.url)}, ${optionsStr})\n  .then(res => res.json())\n  .then(data => console.log(data))\n  .catch(err => console.error(err));`;
}

/**
 * Generates Python requests code from parsed cURL.
 * @param {object} parsed
 * @returns {string}
 */
export function generatePythonCode(parsed) {
  if (!parsed || !parsed.url) return '';

  const lines = ['import requests'];
  lines.push(`url = ${JSON.stringify(parsed.url)}`);

  if (parsed.headers && parsed.headers.length > 0) {
    const headersObj = {};
    parsed.headers.forEach(h => {
      if (Object.prototype.hasOwnProperty.call(headersObj, h.name)) {
        const sep = h.name.toLowerCase() === 'cookie' ? '; ' : ', ';
        headersObj[h.name] = `${headersObj[h.name]}${sep}${h.value}`;
      } else {
        headersObj[h.name] = h.value;
      }
    });
    lines.push(`headers = ${toPythonLiteral(headersObj)}`);
  } else {
    lines.push('headers = {}');
  }

  const STANDARD_PY_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
  const rawMethod = String(parsed.method || 'GET').trim().toUpperCase() || 'GET';
  const method = rawMethod.toLowerCase();
  const buildRequestsCall = (extraArgs = '') => {
    const suffix = extraArgs ? `, ${extraArgs}` : '';
    if (STANDARD_PY_METHODS.has(method)) {
      return `response = requests.${method}(url, headers=headers${suffix})`;
    }
    return `response = requests.request(${JSON.stringify(rawMethod)}, url, headers=headers${suffix})`;
  };

  if (parsed.rawBody && !['get', 'head'].includes(method)) {
    if (parsed.isJsonBody) {
      let jsonVal = null;
      let parsedOk = false;
      try {
        jsonVal = JSON.parse(parsed.rawBody);
        parsedOk = true;
      } catch {
        parsedOk = false;
      }
      if (parsedOk) {
        lines.push(`data = ${toPythonLiteral(jsonVal)}`);
        lines.push(buildRequestsCall('json=data'));
      } else {
        lines.push(`data = ${JSON.stringify(parsed.rawBody)}`);
        lines.push(buildRequestsCall('data=data'));
      }
    } else {
      lines.push(`data = ${JSON.stringify(parsed.rawBody)}`);
      lines.push(buildRequestsCall('data=data'));
    }
  } else {
    lines.push(buildRequestsCall());
  }

  lines.push('print(response.status_code)');
  lines.push('print(response.text)');

  return lines.join('\n');
}
