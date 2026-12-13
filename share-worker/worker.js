/**
 * Qollect Share Relay - Cloudflare Worker
 * 
 * High-performance, zero-knowledge, ephemeral clipboard sharing relay.
 * - End-to-End Encrypted (E2EE): Server only stores ciphertext. Key resides exclusively in URL hash.
 * - Auto-expiring: Content is physically purged after 10 minutes via Cloudflare KV TTL.
 * - Self-contained: Zero external runtime dependencies. Built-in modern responsive decryption UI.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Qollect-Client, Authorization',
};

const VALID_SHARE_TYPES = new Set(['text', 'image', 'file']);
const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'Pragma': 'no-cache',
};
const BASE_HTML_SECURITY_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob: data:; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const HTML_SECURITY_HEADERS = {
  ...BASE_HTML_SECURITY_HEADERS,
  ...NO_STORE_HEADERS,
};
const DOCS_HTML_HEADERS = {
  ...BASE_HTML_SECURITY_HEADERS,
  'Cache-Control': 'public, max-age=300',
};
const BASE64_LIKE_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;

// 10 minutes retention in seconds
const DEFAULT_TTL_SECONDS = 600;
const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2MB limit

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    // API: Push encrypted payload
    if (request.method === 'POST' && (path === '/api/share' || path === '/api/share/')) {
      return handleShareUpload(request, env);
    }

    // Web UI / Raw API: View or inspect shared item
    if (request.method === 'GET' || request.method === 'HEAD') {
      const match = path.match(/^\/s\/([a-zA-Z0-9_-]+)$/);
      if (match) {
        const id = match[1];
        const wantsJson = url.searchParams.get('format') === 'json' || request.headers.get('Accept')?.includes('application/json');
        return handleShareView(id, env, wantsJson, request.method === 'HEAD');
      }
    }

    // Documentation / Self-hosting guide
    if ((request.method === 'GET' || request.method === 'HEAD') && (path === '/docs' || path === '/docs/' || path === '/guide')) {
      return new Response(request.method === 'HEAD' ? null : renderDocsHtml(), {
        status: 200,
        headers: DOCS_HTML_HEADERS,
      });
    }

    // Health check
    if ((request.method === 'GET' || request.method === 'HEAD') && (path === '/healthz' || path === '/')) {
      return new Response(request.method === 'HEAD' ? null : JSON.stringify({ status: 'ok', service: 'qollect-share-relay', docs: `${url.origin}/docs` }), {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    return new Response('Not Found', { status: 404, headers: CORS_HEADERS });
  },
};

async function readBodyTextWithLimit(request, maxBytes) {
  if (!request.body) {
    const fallbackText = await request.text();
    if (new TextEncoder().encode(fallbackText).byteLength > maxBytes) {
      return { tooLarge: true, text: '' };
    }
    return { tooLarge: false, text: fallbackText };
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch (_) {}
          return { tooLarge: true, text: '' };
        }
        chunks.push(value);
      }
    }
  } finally {
    try { reader.releaseLock(); } catch (_) {}
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { tooLarge: false, text: new TextDecoder().decode(merged) };
}

function decodeBase64ByteLength(raw) {
  const cleaned = raw.trim();
  if (!cleaned || !BASE64_LIKE_RE.test(cleaned)) return -1;
  const standard = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (standard.length % 4)) % 4;
  try {
    return atob(standard + '='.repeat(padLen)).length;
  } catch (_) {
    return -1;
  }
}

function sanitizeShareFilename(raw) {
  if (typeof raw !== 'string') return null;
  const stripped = raw
    .replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '')
    .split(/[/\\]/)
    .pop()
    ?.trim();
  if (!stripped || stripped === '.' || stripped === '..') return null;
  return stripped.slice(0, 255);
}

async function handleShareUpload(request, env) {
  try {
    const clientHeader = request.headers.get('X-Qollect-Client');
    if (clientHeader !== 'qollect-desktop') {
      return new Response(JSON.stringify({ error: 'Forbidden: unauthorized client request' }), {
        status: 403,
        headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    // Optional Cloudflare Rate Limiting binding (configure SHARE_RATE_LIMITER in wrangler.toml)
    if (env.SHARE_RATE_LIMITER && typeof env.SHARE_RATE_LIMITER.limit === 'function') {
      const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
      const outcome = await env.SHARE_RATE_LIMITER.limit({ key: `share:${clientIp}` });
      if (outcome && outcome.success === false) {
        return new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
          status: 429,
          headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
        });
      }
    }

    // Optional deployment-level Bearer token (configure SHARE_UPLOAD_TOKEN via `wrangler secret put`)
    const requiredToken = typeof env.SHARE_UPLOAD_TOKEN === 'string' ? env.SHARE_UPLOAD_TOKEN.trim() : '';
    if (requiredToken) {
      const authHeader = request.headers.get('Authorization') || '';
      const provided = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!provided || !(await timingSafeEqualString(provided, requiredToken))) {
        return new Response(JSON.stringify({ error: 'Unauthorized: invalid share token' }), {
          status: 401,
          headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
        });
      }
    }

    const contentLength = parseInt(request.headers.get('Content-Length') || '0', 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_PAYLOAD_BYTES) {
      return new Response(JSON.stringify({ error: 'Payload exceeds 2MB limit' }), {
        status: 413,
        headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const { tooLarge, text: bodyText } = await readBodyTextWithLimit(request, MAX_PAYLOAD_BYTES);
    if (tooLarge) {
      return new Response(JSON.stringify({ error: 'Payload exceeds 2MB limit' }), {
        status: 413,
        headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    let body;
    try {
      body = JSON.parse(bodyText);
    } catch (_) {
      return new Response(JSON.stringify({ error: 'Malformed JSON payload' }), {
        status: 400,
        headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    if (
      !body ||
      typeof body.ciphertext !== 'string' ||
      !body.ciphertext.trim() ||
      typeof body.iv !== 'string' ||
      !body.iv.trim()
    ) {
      return new Response(JSON.stringify({ error: 'Invalid payload: ciphertext and iv must be non-empty strings' }), {
        status: 400,
        headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const ciphertext = body.ciphertext.trim();
    const iv = body.iv.trim();
    if (!BASE64_LIKE_RE.test(ciphertext) || decodeBase64ByteLength(iv) !== 12) {
      return new Response(JSON.stringify({ error: 'Invalid payload: malformed base64 ciphertext or 12-byte iv' }), {
        status: 400,
        headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const shareType = typeof body.type === 'string' && VALID_SHARE_TYPES.has(body.type) ? body.type : 'text';
    const safeFilename = sanitizeShareFilename(body.filename);

    if (!env.SHARE_KV) {
      return new Response(JSON.stringify({ error: 'Worker KV binding SHARE_KV is not configured' }), {
        status: 500,
        headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    // Generate unbiased collision-resistant 12-char id with existence check
    let id = generateId(12);
    for (let attempt = 0; attempt < 3; attempt++) {
      const existing = await env.SHARE_KV.get(id);
      if (!existing) break;
      id = generateId(12);
    }

    const payload = JSON.stringify({
      ciphertext,
      iv,
      type: shareType,
      filename: safeFilename,
      created_at: Date.now(),
    });

    await env.SHARE_KV.put(id, payload, { expirationTtl: DEFAULT_TTL_SECONDS });

    const origin = new URL(request.url).origin;
    return new Response(
      JSON.stringify({
        id,
        url: `${origin}/s/${id}`,
        ttl_seconds: DEFAULT_TTL_SECONDS,
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
      }
    );
  } catch (err) {
    console.error('Share upload failed:', err);
    return new Response(JSON.stringify({ error: 'Internal Server Error' }), {
      status: 500,
      headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
    });
  }
}

async function timingSafeEqualString(a, b) {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const ba = new Uint8Array(da);
  const bb = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0;
}

async function handleShareView(id, env, wantsJson, isHead = false) {
  if (!env.SHARE_KV) {
    return new Response(isHead ? null : 'Worker KV binding SHARE_KV is not configured', { status: 500 });
  }

  const raw = await env.SHARE_KV.get(id);
  if (!raw) {
    if (wantsJson) {
      return new Response(isHead ? null : JSON.stringify({ error: 'Expired or not found' }), {
        status: 404,
        headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
      });
    }
    return new Response(isHead ? null : renderExpiredHtml(), {
      status: 404,
      headers: HTML_SECURITY_HEADERS,
    });
  }

  if (wantsJson) {
    return new Response(isHead ? null : raw, {
      status: 200,
      headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (_) {
    return new Response(isHead ? null : renderExpiredHtml(), {
      status: 500,
      headers: HTML_SECURITY_HEADERS,
    });
  }
  return new Response(isHead ? null : renderDecryptionHtml(id, data), {
    status: 200,
    headers: HTML_SECURITY_HEADERS,
  });
}

function generateId(length = 12) {
  const chars = '23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
  const maxValid = Math.floor(256 / chars.length) * chars.length; // 216 -> unbiased rejection sampling
  let id = '';
  const buf = new Uint8Array(length * 2);
  while (id.length < length) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && id.length < length; i++) {
      if (buf[i] < maxValid) {
        id += chars[buf[i] % chars.length];
      }
    }
  }
  return id;
}

function escapeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function renderExpiredHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>分享已失效 · Qollect</title>
  <style>
    :root {
      --bg: #0f1117;
      --card: #181b24;
      --border: #262a36;
      --text: #e2e8f0;
      --muted: #8492a6;
      --accent: #f43f5e;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1.5rem;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 2.5rem 2rem;
      max-width: 420px;
      width: 100%;
      text-align: center;
      box-shadow: 0 16px 36px rgba(0, 0, 0, 0.4);
    }
    .icon {
      width: 56px;
      height: 56px;
      border-radius: 50%;
      background: rgba(244, 63, 94, 0.12);
      color: var(--accent);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 28px;
      margin-bottom: 1.25rem;
    }
    h1 { font-size: 1.25rem; font-weight: 600; margin-bottom: 0.5rem; }
    p { color: var(--muted); font-size: 0.9rem; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">⌛</div>
    <h1>分享已失效或已销毁</h1>
    <p>该剪贴板分享已达到 10 分钟保留时限，数据已从服务器物理永久销毁。若仍需查看，请在发送端重新发起分享。</p>
  </div>
</body>
</html>`;
}

function renderDecryptionHtml(id, data) {
  const safeData = escapeJsonForScript(data);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Qollect 极速分享</title>
  <style>
    :root {
      --bg: #0d1117;
      --card: #161b22;
      --border: #30363d;
      --text: #f0f6fc;
      --muted: #8b949e;
      --primary: #38bdf8;
      --primary-hover: #0284c7;
      --success: #34d399;
      --radius: 12px;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 1.25rem;
    }
    .container {
      max-width: 680px;
      width: 100%;
      margin: auto;
      display: flex;
      flex-direction: column;
      gap: 1.25rem;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 0.5rem;
      border-bottom: 1px solid var(--border);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 8px;
      font-weight: 600;
      font-size: 1.1rem;
      color: var(--text);
    }
    .brand-icon {
      width: 24px;
      height: 24px;
      border-radius: 6px;
      background: linear-gradient(135deg, #38bdf8, #818cf8);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 14px;
      font-weight: bold;
      color: #0d1117;
    }
    .badge {
      font-size: 0.75rem;
      padding: 3px 8px;
      border-radius: 100px;
      background: rgba(56, 189, 248, 0.15);
      color: var(--primary);
      font-weight: 500;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 1.25rem;
      position: relative;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.4);
    }
    .content-box {
      font-size: 0.95rem;
      line-height: 1.6;
      white-space: pre-wrap;
      word-break: break-word;
      user-select: text;
      -webkit-user-select: text;
      max-height: 55vh;
      overflow-y: auto;
      color: #e6edf3;
      padding: 0.5rem 0;
    }
    .image-preview {
      max-width: 100%;
      border-radius: 8px;
      display: block;
      margin: auto;
      max-height: 60vh;
      object-fit: contain;
    }
    .btn-action {
      background: var(--primary);
      color: #0b0f19;
      border: none;
      border-radius: var(--radius);
      padding: 0.85rem 1.25rem;
      font-size: 1rem;
      font-weight: 600;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      transition: all 0.15s ease;
      width: 100%;
      box-shadow: 0 4px 14px rgba(56, 189, 248, 0.3);
    }
    .btn-action:active {
      transform: scale(0.98);
      background: var(--primary-hover);
    }
    .btn-action.success {
      background: var(--success);
      color: #062817;
      box-shadow: 0 4px 14px rgba(52, 211, 153, 0.3);
    }
    .footer {
      text-align: center;
      font-size: 0.78rem;
      color: var(--muted);
      line-height: 1.5;
    }
    .fallback-textarea {
      position: absolute;
      left: -9999px;
      top: -9999px;
      opacity: 0;
    }
    .error-msg {
      color: #f87171;
      text-align: center;
      padding: 1rem;
      font-size: 0.9rem;
    }
    .spinner {
      border: 3px solid rgba(255,255,255,0.1);
      border-top-color: var(--primary);
      border-radius: 50%;
      width: 24px;
      height: 24px;
      animation: spin 0.8s linear infinite;
      margin: 1rem auto;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="brand">
        <div class="brand-icon">Q</div>
        <span>Qollect</span>
      </div>
      <div class="badge">
        <span>🔒 端到端加密</span>
      </div>
    </div>

    <div class="card" id="mainCard">
      <div id="loadingView">
        <div class="spinner"></div>
        <p style="text-align:center; color:var(--muted); font-size:0.85rem;">正在本地解密内容...</p>
      </div>

      <div id="contentView" style="display:none;">
        <div class="content-box" id="textContent"></div>
        <img class="image-preview" id="imageContent" style="display:none;" alt="Decrypted Image" />
      </div>

      <div id="errorView" class="error-msg" style="display:none;"></div>
    </div>

    <button id="copyBtn" class="btn-action" style="display:none;">
      <span id="btnIcon">📋</span>
      <span id="btnLabel">一键复制全文</span>
    </button>

    <div class="footer">
      10 分钟阅后即焚 · 解密在手机本地完成 · 数据不出私有域
    </div>
  </div>

  <textarea id="hiddenArea" class="fallback-textarea" readonly></textarea>

  <script>
    const payload = ${safeData};
    let decryptedText = '';
    let activeObjectUrl = null;
    const isWeChat = /MicroMessenger/i.test(navigator.userAgent || '');

    window.addEventListener('pagehide', () => {
      if (activeObjectUrl) {
        try { URL.revokeObjectURL(activeObjectUrl); } catch (_) {}
        activeObjectUrl = null;
      }
    });

    function base64ToBytes(base64) {
      const normalized = String(base64 || '').trim().replace(/-/g, '+').replace(/_/g, '/');
      const padLen = (4 - (normalized.length % 4)) % 4;
      const bin = atob(normalized + '='.repeat(padLen));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return bytes;
    }

    function triggerDownload(url, filename) {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }

    async function decrypt() {
      const hash = window.location.hash.slice(1).trim();
      if (!hash) {
        showError('链接缺少解密密钥（Hash Key），无法在本地还原内容。');
        return;
      }
      if (!window.crypto || !window.crypto.subtle) {
        showError('当前页面非安全上下文（需通过 HTTPS 访问），浏览器禁止调用本地加密接口。');
        return;
      }

      try {
        const rawKey = base64ToBytes(hash);
        const cryptoKey = await window.crypto.subtle.importKey(
          'raw',
          rawKey,
          { name: 'AES-GCM' },
          false,
          ['decrypt']
        );

        const iv = base64ToBytes(payload.iv);
        const ciphertext = base64ToBytes(payload.ciphertext);

        const decryptedBuffer = await window.crypto.subtle.decrypt(
          { name: 'AES-GCM', iv },
          cryptoKey,
          ciphertext
        );

        document.getElementById('loadingView').style.display = 'none';
        document.getElementById('contentView').style.display = 'block';

        if (payload.type === 'image') {
          const filename = payload.filename || 'clipboard.png';
          const mime = /\.jpe?g$/i.test(filename) ? 'image/jpeg'
            : /\.webp$/i.test(filename) ? 'image/webp'
            : /\.gif$/i.test(filename) ? 'image/gif'
            : 'image/png';
          const blob = new Blob([decryptedBuffer], { type: mime });
          const url = URL.createObjectURL(blob);
          activeObjectUrl = url;
          const img = document.getElementById('imageContent');
          img.src = url;
          img.style.display = 'block';

          const copyBtn = document.getElementById('copyBtn');
          copyBtn.style.display = 'flex';
          document.getElementById('btnLabel').textContent = isWeChat ? '长按上方图片保存（或点此下载）' : '下载图片';
          copyBtn.onclick = () => {
            if (isWeChat) {
              alert('微信内置浏览器会拦截直接下载，请长按上方图片保存，或点击右上角“在浏览器中打开”。');
              return;
            }
            triggerDownload(url, filename);
          };
        } else if (payload.type === 'file') {
          const filename = payload.filename || 'shared-file.bin';
          const byteSize = decryptedBuffer.byteLength;
          const sizeLabel = byteSize >= 1024 * 1024
            ? (byteSize / (1024 * 1024)).toFixed(2) + ' MB'
            : byteSize >= 1024
              ? (byteSize / 1024).toFixed(1) + ' KB'
              : byteSize + ' B';
          const blob = new Blob([decryptedBuffer], { type: 'application/octet-stream' });
          const url = URL.createObjectURL(blob);
          activeObjectUrl = url;
          const textEl = document.getElementById('textContent');
          textEl.textContent = '文件：' + filename + '\\n大小：' + sizeLabel + (isWeChat ? '\\n提示：微信内请点击右上角“在浏览器中打开”以下载文件。' : '');

          const copyBtn = document.getElementById('copyBtn');
          copyBtn.style.display = 'flex';
          document.getElementById('btnLabel').textContent = '下载文件 (' + sizeLabel + ')';
          copyBtn.onclick = () => {
            if (isWeChat) {
              alert('微信内置浏览器不支持直接下载加密文件，请点击右上角菜单选择“在默认浏览器中打开”。');
              return;
            }
            triggerDownload(url, filename);
          };
        } else {
          decryptedText = new TextDecoder().decode(decryptedBuffer);
          const textEl = document.getElementById('textContent');
          textEl.textContent = decryptedText;

          const copyBtn = document.getElementById('copyBtn');
          copyBtn.style.display = 'flex';
          copyBtn.onclick = handleCopy;
        }
      } catch (err) {
        console.error('Decryption failed:', err);
        showError('解密失败：密钥错误或内容已被篡改。');
      }
    }

    function copyViaTextareaFallback(text) {
      const textarea = document.getElementById('hiddenArea');
      const prevReadOnly = textarea.readOnly;
      textarea.readOnly = false;
      textarea.value = text;
      textarea.focus();
      textarea.select();
      try {
        textarea.setSelectionRange(0, textarea.value.length);
      } catch (_) {}
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (_) {}
      textarea.value = '';
      textarea.readOnly = prevReadOnly;
      textarea.blur();
      return ok;
    }

    async function handleCopy() {
      const copyBtn = document.getElementById('copyBtn');
      const btnLabel = document.getElementById('btnLabel');
      const btnIcon = document.getElementById('btnIcon');

      let copied = false;
      if (isWeChat || !navigator.clipboard || !navigator.clipboard.writeText) {
        copied = copyViaTextareaFallback(decryptedText);
      }
      if (!copied && navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(decryptedText);
          copied = true;
        } catch (_) {}
      }
      if (!copied) {
        copied = copyViaTextareaFallback(decryptedText);
      }

      if (copied) {
        copyBtn.classList.add('success');
        btnIcon.textContent = '✓';
        btnLabel.textContent = '已复制到剪贴板！';
        setTimeout(() => {
          copyBtn.classList.remove('success');
          btnIcon.textContent = '📋';
          btnLabel.textContent = '一键复制全文';
        }, 2200);
      } else {
        alert('自动复制受限，请在上方框内长按选中文本复制。');
      }
    }

    function showError(msg) {
      document.getElementById('loadingView').style.display = 'none';
      const errEl = document.getElementById('errorView');
      errEl.textContent = msg;
      errEl.style.display = 'block';
    }

    decrypt();
  </script>
</body>
</html>`;
}

function renderDocsHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Qollect 端到端加密分享中继 · 自建部署指引</title>
  <style>
    :root {
      --bg: #0d1117;
      --card: #161b22;
      --border: #30363d;
      --text: #f0f6fc;
      --muted: #8b949e;
      --primary: #38bdf8;
      --primary-hover: #0284c7;
      --code-bg: #0a0d13;
      --accent: #a78bfa;
      --tag-bg: rgba(56, 189, 248, 0.12);
      --radius: 12px;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      line-height: 1.6;
      padding: 2rem 1.25rem 4rem;
    }
    .container {
      max-width: 760px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 1.75rem;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid var(--border);
      padding-bottom: 1.25rem;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      font-size: 1.25rem;
      color: var(--text);
      text-decoration: none;
    }
    .brand-icon {
      width: 32px;
      height: 32px;
      border-radius: 8px;
      background: linear-gradient(135deg, #38bdf8, #818cf8);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      font-weight: bold;
      color: #0d1117;
    }
    .github-link {
      color: var(--muted);
      font-size: 0.9rem;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: color 0.15s ease;
    }
    .github-link:hover { color: var(--text); }
    h1 {
      font-size: 1.75rem;
      font-weight: 700;
      line-height: 1.3;
      margin-bottom: 0.5rem;
    }
    p.lead {
      color: var(--muted);
      font-size: 1.05rem;
    }
    .badge {
      display: inline-block;
      font-size: 0.75rem;
      padding: 3px 8px;
      border-radius: 999px;
      background: var(--tag-bg);
      color: var(--primary);
      font-weight: 600;
      margin-bottom: 0.5rem;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 1.5rem;
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    h2 {
      font-size: 1.25rem;
      font-weight: 600;
      border-bottom: 1px solid rgba(255,255,255,0.08);
      padding-bottom: 0.5rem;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    h3 {
      font-size: 1rem;
      font-weight: 600;
      color: var(--primary);
      margin-top: 0.5rem;
    }
    ul, ol {
      padding-left: 1.4rem;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      color: #cbd5e1;
      font-size: 0.95rem;
    }
    li strong {
      color: var(--text);
    }
    .code-block {
      background: var(--code-bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.85rem 1rem;
      font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
      font-size: 0.88rem;
      overflow-x: auto;
      position: relative;
      color: #e2e8f0;
      line-height: 1.5;
    }
    .callout {
      background: rgba(56, 189, 248, 0.08);
      border-left: 3px solid var(--primary);
      padding: 0.85rem 1rem;
      border-radius: 0 8px 8px 0;
      font-size: 0.9rem;
      color: #cbd5e1;
    }
    .footer {
      text-align: center;
      font-size: 0.85rem;
      color: var(--muted);
      border-top: 1px solid var(--border);
      padding-top: 2rem;
      margin-top: 1rem;
    }
    .footer a {
      color: var(--primary);
      text-decoration: none;
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <a href="/" class="brand">
        <div class="brand-icon">Q</div>
        <span>Qollect Share</span>
      </a>
      <a href="https://github.com/zongqir-apps/qollector" target="_blank" rel="noopener" class="github-link">
        GitHub 源码 ↗
      </a>
    </header>

    <div>
      <span class="badge">E2EE Ephemeral Relay</span>
      <h1>端到端加密分享中继自建指南</h1>
      <p class="lead">3 分钟利用免费的 Cloudflare Workers + KV 搭建属于你的 10 分钟阅后即焚剪贴板中继端点。</p>
    </div>

    <div class="card">
      <h2>🛡️ 核心隐私与安全机制</h2>
      <ul>
        <li>
          <strong>零知识加密（Zero-Knowledge）</strong>：发送端（Qollect 桌面端）在本地通过 Web Crypto 原生 AES-256-GCM 算法加密；解密密钥仅保存在分享链接 URL 的 <code>#Hash</code> 锚点中，根据 HTTP 规范该密钥永远不会发送到云端。
        </li>
        <li>
          <strong>物理层 10 分钟自动销毁</strong>：写入 Cloudflare KV 时显式绑定 <code>expirationTtl: 600</code>，到期由全球 Anycast 边缘存储物理清退，服务端零留存。
        </li>
        <li>
          <strong>零外部依赖与现代化 UI</strong>：纯原生单文件实现，内置全套自适应手机微信扫码与现代系统相机的解密展示页与复制保障。
        </li>
      </ul>
    </div>

    <div class="card">
      <h2>🚀 3 分钟一键部署指南</h2>
      
      <h3>1. 安装 Wrangler CLI 并登录</h3>
      <div class="code-block">npm install -g wrangler<br>wrangler login</div>

      <h3>2. 创建 Cloudflare KV 存储空间</h3>
      <div class="code-block">cd share-worker<br>wrangler kv namespace create SHARE_KV</div>
      <p style="font-size:0.9rem; color:var(--muted);">将命令输出的 <code>id</code> 填入 <code>share-worker/wrangler.toml</code> 的 <code>kv_namespaces[0].id</code> 中。</p>

      <h3>3. 发布部署上线</h3>
      <div class="code-block">wrangler deploy</div>
      <p style="font-size:0.9rem; color:var(--muted);">部署完成后终端将输出访问域名：<code>https://qollect-share-relay.&lt;your-subdomain&gt;.workers.dev</code>。</p>

      <h3>4. 绑定自定义域名（强烈推荐）</h3>
      <div class="callout">
        <strong>💡 提示</strong>：由于 <code>*.workers.dev</code> 域名在国内部分网络环境可能存在访问波动，建议在 Cloudflare 控制台给 Worker 绑定自定义域名（如 <code>qollect-share.yourdomain.com</code>），享受全球 Anycast CDN 秒级直连。
      </div>
    </div>

    <div class="card">
      <h2>⚙️ 在 Qollect 客户端中接入</h2>
      <ol>
        <li>打开 Qollect 客户端，进入 <strong>设置</strong> → <strong>集成与服务</strong>；</li>
        <li>定位至 <strong>自定义分享中继端点</strong> 输入框；</li>
        <li>填入你的专属中继域名（如 <code>https://qollect-share.yourdomain.com</code>）；</li>
        <li>点击保存后，客户端所有长文本与图片跨设备扫码分享将自动使用你的自建私有服务！</li>
      </ol>
    </div>

    <div class="footer">
      Powered by Cloudflare Workers · <a href="https://github.com/zongqir-apps/qollector" target="_blank" rel="noopener">Qollect 开源项目</a>
    </div>
  </div>
</body>
</html>`;
}

