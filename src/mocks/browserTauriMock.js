/**
 * Browser Development Mock Shield for Tauri IPC
 *
 * Automatically activates when running in a pure browser (e.g. `npm run dev` via remote VS Code)
 * without a native Tauri webview. Provides in-memory / localStorage mock data and IPC fallbacks.
 */

if (typeof window !== 'undefined' && !window.__TAURI_INTERNALS__) {
  console.log('[BrowserMock] Tauri native runtime not detected. Initializing Browser Dev Mock Shield...');

  const STORAGE_KEY_ITEMS = 'qollect.mock.items.v8';
  const STORAGE_KEY_GENERAL_CONFIG = 'qollect.mock.generalConfig.v1';

  const defaultGeneralConfig = {
    language: 'zh-CN',
    theme_mode: 'light',
    accent_color: 'blue',
    autostart_enabled: false,
    workbench_panel_enabled: true,
    auto_paste_on_double_click: false,
    copy_on_select_enabled: false,
    copy_on_select_double_click_enabled: true,
    copy_on_select_smart_replace_enabled: true,
    copy_on_select_key_fallback_enabled: false,
    copy_qollect_source_items: true,
    filter_noise_digits_enabled: true,
    ignore_sensitive_clipboard_enabled: true,
    collapse_duplicate_items_enabled: true,
    history_tag_shortcut_enabled: true,
    text_chunk_splitter_enabled: false,
    auto_cleanup_enabled: true,
    cleanup_max_items: 2000,
    cleanup_max_age_days: 30,
    startup_favorites_view_enabled: false,
  };

  const loadMockGeneralConfig = () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_GENERAL_CONFIG);
      if (raw) return { ...defaultGeneralConfig, ...JSON.parse(raw) };
    } catch {}
    return { ...defaultGeneralConfig };
  };

  const saveMockGeneralConfig = (nextConfig) => {
    try {
      localStorage.setItem(STORAGE_KEY_GENERAL_CONFIG, JSON.stringify(nextConfig));
    } catch {}
  };

  const defaultMockItems = [
    {
      id: 'mock_note_1',
      type_: 'text',
      content: '💡 欢迎体验 Qollect 跨平台剪贴板！\n\n- 单击卡片：打开右侧预览与就地编辑\n- 双击卡片：快速复制内容到剪贴板\n- 右键菜单：快捷备注、标签管理与收藏置顶',
      user_note: '快速入门说明',
      is_pinned: true,
      workbench_id: 'default',
      is_favorite: true,
      favorite_order: 1,
      created_at: Math.floor(Date.now() / 1000) - 1200,
      updated_at: Math.floor(Date.now() / 1000) - 600,
      source_app: 'Qollect.exe',
      metadata: JSON.stringify({ card_bg: 'sand' }),
      tags: JSON.stringify(['便签', '指南']),
    },
    {
      id: 'mock_note_2',
      type_: 'text',
      content: '// 剪贴板支持多语言代码高亮与智能转换\nfunction calculateLayout(nodes) {\n  return nodes.map((node, i) => ({\n    ...node,\n    x: (i % 3) * 280 + 40,\n    y: Math.floor(i / 3) * 200 + 40\n  }));\n}',
      code_language: 'javascript',
      user_note: '',
      is_pinned: false,
      workbench_id: 'default',
      is_favorite: false,
      created_at: Math.floor(Date.now() / 1000) - 3600,
      updated_at: Math.floor(Date.now() / 1000) - 1800,
      source_app: 'Code.exe',
      metadata: JSON.stringify({ card_bg: 'sky' }),
      tags: JSON.stringify(['代码', 'JS']),
    },
    {
      id: 'mock_note_3',
      type_: 'text',
      content: '📌 空间记忆（Spatial Memory）\n\n把高频模板收藏到收藏看板，按标签横向分组，搜索与日常历史流完全隔离！',
      user_note: '收藏模板',
      is_pinned: false,
      workbench_id: 'default',
      is_favorite: true,
      favorite_order: 2,
      created_at: Math.floor(Date.now() / 1000) - 7200,
      updated_at: Math.floor(Date.now() / 1000) - 3600,
      source_app: 'Notion.exe',
      metadata: JSON.stringify({ card_bg: 'mint' }),
      tags: JSON.stringify(['设计', '效率']),
    },
    {
      id: 'mock_note_4',
      type_: 'link',
      content: 'https://qollect.zongqir.com/changelog',
      user_note: 'Qollect 官方更新日志',
      is_pinned: false,
      workbench_id: 'default',
      is_favorite: false,
      created_at: Math.floor(Date.now() / 1000) - 10800,
      updated_at: Math.floor(Date.now() / 1000) - 5400,
      source_app: 'chrome.exe',
      metadata: JSON.stringify({
        link_title: 'Qollect Changelog',
        link_description: 'Release history for Qollect clipboard manager',
      }),
      tags: JSON.stringify(['链接']),
    },
    {
      id: 'mock_note_5',
      type_: 'text',
      content: '✨ 点击预览工具栏的小魔棒\n即可就地执行 AI 排版、中英翻译、要点提取与润色！',
      user_note: '',
      is_pinned: false,
      workbench_id: 'default',
      is_favorite: false,
      created_at: Math.floor(Date.now() / 1000) - 16000,
      updated_at: Math.floor(Date.now() / 1000) - 8000,
      source_app: 'WeChat.exe',
      metadata: JSON.stringify({ card_bg: 'rose' }),
      tags: JSON.stringify(['AI']),
    },
  ];

  const saveMockItems = (items) => {
    try {
      localStorage.setItem(STORAGE_KEY_ITEMS, JSON.stringify(items));
    } catch {}
  };

  const loadMockItems = () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_ITEMS);
      if (raw) return JSON.parse(raw);
    } catch {}
    saveMockItems(defaultMockItems);
    return defaultMockItems;
  };

  const buildMinimalPdfDataUrl = () => {
    const objs = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 220] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
      '5 0 obj\n<< /Length 74 >>\nstream\nBT /F1 18 Tf 28 150 Td (Qollect PDF Preview Smoke) Tj 0 -30 Td (v0.8.0 OK) Tj ET\nendstream\nendobj\n',
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (const obj of objs) {
      offsets.push(pdf.length);
      pdf += obj;
    }
    const xrefPos = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i += 1) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    return `data:application/pdf;base64,${btoa(pdf)}`;
  };

  const MOCK_SCREENSHOT_SVG = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2563EB"/><stop offset="100%" stop-color="#7C3AED"/></linearGradient></defs><rect width="640" height="360" rx="16" fill="url(#g)"/><rect x="32" y="32" width="576" height="296" rx="12" fill="#0F172A" fill-opacity="0.72"/><text x="64" y="128" fill="#FFFFFF" font-family="sans-serif" font-size="30" font-weight="700">Qollect Image &amp; OCR Preview</text><text x="64" y="182" fill="#CBD5E1" font-family="monospace" font-size="20">Screenshot 640x360 · OCR Verified</text><rect x="64" y="220" width="220" height="44" rx="8" fill="#38BDF8"/><text x="92" y="249" fill="#0F172A" font-family="sans-serif" font-size="18" font-weight="700">READY FOR COPY</text></svg>',
  )}`;
  const MOCK_PDF_DATA_URL = buildMinimalPdfDataUrl();
  // Tiny valid silent WAV (44-byte header + 4 samples) so <audio> loads with zero 404/media errors
  const MOCK_AUDIO_DATA_URL = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
  const MOCK_VIDEO_DATA_URL = 'data:video/mp4;base64,';

  const mockConvertFileSrc = (rawPath) => {
    const p = String(rawPath || '');
    if (p.startsWith('data:') || p.startsWith('blob:') || p.startsWith('http')) return p;
    if (p.endsWith('.pdf')) return MOCK_PDF_DATA_URL;
    if (p.endsWith('.mp3') || p.endsWith('.wav')) return MOCK_AUDIO_DATA_URL;
    if (p.endsWith('.mp4') || p.endsWith('.webm')) return MOCK_VIDEO_DATA_URL;
    if (p.includes('/mock/images/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(p)) {
      return MOCK_SCREENSHOT_SVG;
    }
    return p;
  };

  const mockPreviewFile = (filePath) => {
    const p = String(filePath || '').trim();
    if (p.endsWith('missing.txt')) {
      throw new Error('File not found');
    }
    if (p === '/mock/folders/workspace') {
      return {
        preview_type: 'directory',
        file_path: p,
        file_name: 'workspace',
        file_size: 0,
        text_content: null,
        text_truncated: false,
        is_directory: true,
        directory_items: [
          { name: 'src', path: '/mock/folders/workspace/src', is_directory: true, size: 0, extension: '' },
          { name: 'README.md', path: '/mock/files/README.md', is_directory: false, size: 1840, extension: 'md' },
          { name: 'config.json', path: '/mock/files/config.json', is_directory: false, size: 71200, extension: 'json' },
        ],
      };
    }
    if (p === '/mock/folders/workspace/src') {
      return {
        preview_type: 'directory',
        file_path: p,
        file_name: 'src',
        file_size: 0,
        text_content: null,
        text_truncated: false,
        is_directory: true,
        directory_items: [
          { name: 'App.jsx', path: '/mock/files/config.json', is_directory: false, size: 12480, extension: 'jsx' },
          { name: 'main.jsx', path: '/mock/files/README.md', is_directory: false, size: 2380, extension: 'jsx' },
        ],
      };
    }
    if (p.endsWith('.pdf')) {
      return {
        preview_type: 'pdf',
        file_path: p,
        file_name: p.split(/[\\/]/).pop() || 'report.pdf',
        file_size: 24576,
        text_content: null,
        text_truncated: false,
        is_directory: false,
        directory_items: null,
      };
    }
    if (p.endsWith('.md')) {
      return {
        preview_type: 'text',
        file_path: p,
        file_name: p.split(/[\\/]/).pop() || 'README.md',
        file_size: 1840,
        text_content: '# Qollect 文件预览\n\n支持 **Markdown 渲染**、代码片段与目录钻取。\n\n- 列表项 A\n- 列表项 B',
        text_truncated: false,
        is_directory: false,
        directory_items: null,
      };
    }
    if (p.endsWith('.json') || p.endsWith('.txt')) {
      return {
        preview_type: 'text',
        file_path: p,
        file_name: p.split(/[\\/]/).pop() || 'config.json',
        file_size: 71200,
        text_content: '{\n  "service": "qollect",\n  "version": "0.8.0",\n  "schema": 13\n}',
        text_truncated: true,
        is_directory: false,
        directory_items: null,
      };
    }
    if (/\.(png|jpe?g|webp|gif|svg)$/i.test(p)) {
      return {
        preview_type: 'image',
        file_path: p,
        file_name: p.split(/[\\/]/).pop() || 'photo.png',
        file_size: 158400,
        text_content: null,
        text_truncated: false,
        is_directory: false,
        directory_items: null,
      };
    }
    if (/\.(mp3|wav)$/i.test(p)) {
      return {
        preview_type: 'audio',
        file_path: p,
        file_name: p.split(/[\\/]/).pop() || 'demo.mp3',
        file_size: 482000,
        text_content: null,
        text_truncated: false,
        is_directory: false,
        directory_items: null,
      };
    }
    if (/\.(mp4|webm)$/i.test(p)) {
      return {
        preview_type: 'video',
        file_path: p,
        file_name: p.split(/[\\/]/).pop() || 'clip.mp4',
        file_size: 2450000,
        text_content: null,
        text_truncated: false,
        is_directory: false,
        directory_items: null,
      };
    }
    return {
      preview_type: 'binary',
      file_path: p,
      file_name: p.split(/[\\/]/).pop() || 'archive.bin',
      file_size: 1048576,
      text_content: null,
      text_truncated: false,
      is_directory: false,
      directory_items: null,
    };
  };

  /** @type {any} */ (window).__QOLLECT_MOCK_COPIED__ = [];

  // Event dispatchers & Tauri callback registry in memory
  const eventListeners = new Map();
  const tauriCallbacks = new Map();
  let nextCallbackId = 1;
  const pluginEventListeners = new Map(); // eventName -> Map<listenerId, callbackId>
  let nextListenerId = 1;

  const dispatchTauriEvent = (eventName, payload) => {
    const legacy = eventListeners.get(eventName) || [];
    legacy.forEach((h) => {
      try { h({ event: eventName, payload }); } catch {}
    });
    const listeners = pluginEventListeners.get(eventName);
    if (listeners) {
      for (const [id, callbackId] of listeners.entries()) {
        const cb = tauriCallbacks.get(callbackId);
        if (typeof cb === 'function') {
          try {
            cb({ event: eventName, id, payload });
          } catch {}
        }
      }
    }
  };

  const mockInvoke = async (cmd, args = {}) => {
    const items = loadMockItems();

    switch (cmd) {
      case 'get_recent_items':
      case 'get_recent_items_light':
        return items;

      case 'get_more_items':
        return [];

      case 'get_collection_favorite_items':
        return items.filter((i) => Boolean(i.is_favorite));

      case 'reorder_collection_favorite_items':
        return true;

      case 'add_clipboard_item_manual':
      case 'add_quick_note': {
        const nowTs = Math.floor(Date.now() / 1000);
        const rawMeta = args.metadata && typeof args.metadata === 'object'
          ? JSON.stringify(args.metadata)
          : (typeof args.metadata === 'string' ? args.metadata : (args.cardBg ? JSON.stringify({ card_bg: args.cardBg }) : null));
        const newItem = {
          id: `item_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          type_: args.contentType || 'text',
          content: args.content || '',
          user_note: args.userNote || '',
          is_pinned: false,
          is_favorite: Boolean(args.autoFavorite),
          created_at: nowTs,
          updated_at: nowTs,
          source_app: 'Qollect.exe',
          metadata: rawMeta,
          tags: Array.isArray(args.tags) ? JSON.stringify(args.tags) : '[]',
        };
        const updated = [newItem, ...items];
        saveMockItems(updated);
        return newItem.id;
      }

      case 'update_item': {
        if (!args.item?.id) return false;
        const updated = items.map((i) => (i.id === args.item.id ? { ...i, ...args.item } : i));
        saveMockItems(updated);
        return true;
      }

      case 'batch_update_tags':
      case 'batch_favorite_items':
      case 'batch_delete_items':
        return true;

      case 'toggle_favorite_item': {
        let nextFavorite = false;
        const updated = items.map((i) => {
          if (i.id !== args.id) return i;
          nextFavorite = !i.is_favorite;
          return { ...i, is_favorite: nextFavorite };
        });
        saveMockItems(updated);
        return nextFavorite;
      }

      case 'delete_item': {
        const updated = items.filter((i) => i.id !== args.id);
        saveMockItems(updated);
        return true;
      }

      case 'search_items':
      case 'search_items_with_filters':
      case 'search_item_ids': {
        const q = String(args.query || '').toLowerCase().trim();
        const filters = args.filters || {};
        let filtered = items;

        if (filters.is_pinned != null) {
          filtered = filtered.filter((i) => Boolean(i.is_pinned) === Boolean(filters.is_pinned));
        }
        if (filters.is_favorite != null) {
          filtered = filtered.filter((i) => Boolean(i.is_favorite) === Boolean(filters.is_favorite));
        }
        if (filters.workbench_id) {
          filtered = filtered.filter((i) => (i.workbench_id || 'default') === filters.workbench_id);
        }
        if (filters.type_filter && filters.type_filter !== 'all') {
          filtered = filtered.filter((i) => i.type_ === filters.type_filter);
        }
        if (filters.require_code_language) {
          filtered = filtered.filter((i) => Boolean(i.code_language));
        }
        const requestedTags = Array.isArray(filters.tag_filter)
          ? filters.tag_filter
          : (Array.isArray(filters.tags) ? filters.tags : []);
        if (requestedTags.length > 0) {
          // Match backend semantics: CollectionBoard uses OR (any) across selected tags,
          // while HistoryStream uses AND unless tag_match_mode === 'any'.
          const matchAny = filters.tag_match_mode === 'any' || Boolean(filters.is_favorite);
          filtered = filtered.filter((i) => {
            let parsedTags = [];
            try {
              parsedTags = JSON.parse(i.tags || '[]');
            } catch {}
            if (!Array.isArray(parsedTags)) return false;
            return matchAny
              ? requestedTags.some((t) => parsedTags.includes(t))
              : requestedTags.every((t) => parsedTags.includes(t));
          });
        }
        if (Array.isArray(filters.source_filter) && filters.source_filter.length > 0) {
          filtered = filtered.filter((i) => filters.source_filter.includes(i.source_app));
        }
        if (Array.isArray(filters.type_tag_filter) && filters.type_tag_filter.length > 0) {
          filtered = filtered.filter((i) => filters.type_tag_filter.includes(i.type_));
        }
        if (q) {
          filtered = filtered.filter((i) => {
            const content = String(i.content || '').toLowerCase();
            const note = String(i.user_note || '').toLowerCase();
            const tags = String(i.tags || '').toLowerCase();
            return content.includes(q) || note.includes(q) || tags.includes(q);
          });
          filtered.sort((a, b) => {
            if (Boolean(b.is_favorite) !== Boolean(a.is_favorite)) {
              return b.is_favorite ? 1 : -1;
            }
            return (b.updated_at || 0) - (a.updated_at || 0);
          });
        }
        return cmd === 'search_item_ids'
          ? filtered.map((i) => i.id).filter(Boolean)
          : filtered;
      }

      case 'get_user_tags': {
        const subset = items.filter((i) => {
          if (args.onlyFavorite && !i.is_favorite) return false;
          if (args.onlyPinned && !i.is_pinned) return false;
          return true;
        });
        const tagSet = new Set();
        subset.forEach((i) => {
          try {
            const parsed = JSON.parse(i.tags || '[]');
            if (Array.isArray(parsed)) parsed.forEach((t) => tagSet.add(t));
          } catch {}
        });
        const qTag = String(args.query || '').trim().toLowerCase();
        return [...tagSet].filter((t) => !qTag || t.toLowerCase().includes(qTag));
      }

      case 'copy_plain_text':
      case 'copy_item': {
        /** @type {any} */ (window).__QOLLECT_MOCK_COPIED__.push({
          cmd,
          id: args.item?.id || args.id || null,
          text: args.text || args.item?.content || null,
          at: Date.now(),
        });
        if (args.text && navigator.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(args.text);
          } catch {}
        }
        return true;
      }

      case 'preview_file':
        return mockPreviewFile(args.filePath);

      case 'open_file_path':
      case 'reveal_file_path':
      case 'reveal_in_folder':
        return true;

      case 'get_general_config':
      case 'load_general_config':
        return loadMockGeneralConfig();

      case 'update_general_config': {
        const current = loadMockGeneralConfig();
        const patch = args.config && typeof args.config === 'object' ? args.config : args;
        saveMockGeneralConfig({ ...current, ...patch });
        return true;
      }

      case 'get_ocr_config':
        return {
          enabled: true,
          language: 'chi_sim+eng',
        };

      case 'has_lock_password':
        return false;

      case 'get_item_by_id':
        return items.find((i) => i.id === args.id) || null;

      case 'detect_and_update_code_language':
        return null;

      case 'get_startup_metrics':
        return {};

      case 'get_health_report':
        return {
          generated_at_utc: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
          app_version: '0.8.0',
          os: 'windows',
          arch: 'x86_64',
          pid: 12345,
          uptime_secs: 3725,
          memory: {
            app_memory_bytes: 28 * 1024 * 1024,
            webview2_process_count: 5,
            webview2_memory_bytes_total: 142 * 1024 * 1024,
          },
          database: {
            db_size_bytes: 2.4 * 1024 * 1024,
            wal_size_bytes: 128 * 1024,
            shm_size_bytes: 32 * 1024,
            schema_version: 13,
            total_items: items.length,
            pinned_items: items.filter((i) => Boolean(i.is_pinned)).length,
            favorite_items: items.filter((i) => Boolean(i.is_favorite)).length,
            quick_check_ok: true,
            quick_check_message: 'ok',
          },
          modules: {
            clipboard_paused: false,
            copy_on_select_enabled: false,
            copy_on_select_key_fallback_enabled: false,
            input_capture_enabled: false,
            chat_context_capture_enabled: false,
            chat_context_capture_mode: 'manual',
            ai_enabled: false,
            ocr_enabled: true,
            mcp_enabled: false,
            collector_enabled: false,
            auto_cleanup_enabled: true,
          },
          circuit_breakers: [],
          logs: {
            crash_log_bytes: 0,
            runtime_log_bytes: 184,
            crash_log_tail: '',
            runtime_log_tail: '[2026-12-12 10:00:00 UTC] [INFO] [clipboard] starting clipboard monitor',
          },
        };

      case 'get_crash_log':
        return '';

      case 'get_runtime_log':
        return '[2026-12-12 10:00:00 UTC] [INFO] [clipboard] starting clipboard monitor';

      case 'clear_crash_log':
      case 'clear_runtime_log':
      case 'report_frontend_error':
        return null;

      case 'get_share_config':
        return {
          provider: 'Relay',
          relay_url: 'https://qollect-share.zongqir.com',
        };

      case 'get_item_share_data': {
        const target = items.find((i) => i.id === args.itemId) || items[0];
        const mockQrSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="160" height="160"><rect width="120" height="120" fill="#fff"/><rect x="10" y="10" width="32" height="32" fill="#111"/><rect x="16" y="16" width="20" height="20" fill="#fff"/><rect x="20" y="20" width="12" height="12" fill="#111"/><rect x="78" y="10" width="32" height="32" fill="#111"/><rect x="84" y="16" width="20" height="20" fill="#fff"/><rect x="88" y="20" width="12" height="12" fill="#111"/><rect x="10" y="78" width="32" height="32" fill="#111"/><rect x="16" y="84" width="20" height="20" fill="#fff"/><rect x="20" y="88" width="12" height="12" fill="#111"/><rect x="52" y="52" width="16" height="16" fill="#111"/><rect x="76" y="52" width="12" height="12" fill="#111"/><rect x="52" y="78" width="12" height="20" fill="#111"/><rect x="78" y="78" width="24" height="12" fill="#111"/></svg>';
        const qrDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(mockQrSvg)}`;
        return {
          method: 'LocalQr',
          qr_code: qrDataUrl,
          url: target?.content || 'https://qollect.zongqir.com',
          content_length: String(target?.content || '').length,
        };
      }

      case 'generate_qr': {
        const mockQrSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="160" height="160"><rect width="120" height="120" fill="#fff"/><rect x="12" y="12" width="30" height="30" fill="#111"/><rect x="78" y="12" width="30" height="30" fill="#111"/><rect x="12" y="78" width="30" height="30" fill="#111"/><rect x="52" y="52" width="16" height="16" fill="#111"/></svg>';
        return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(mockQrSvg)}`;
      }

      case 'open_url':
      case 'open_external_url':
      case 'open_item':
        if (args.url) window.open(args.url, '_blank');
        return true;

      case 'get_ai_config':
        return {
          enabled: false,
          current_provider: 'SiliconFlow',
          credentials: {
            siliconflow: {
              api_key: '',
              model: 'Qwen/Qwen2.5-7B-Instruct',
            },
          },
          auto_translate_enabled: false,
          translate_source_lang: 'en',
          translate_target_lang: 'zh-CN',
        };

      case 'get_lock_status':
        return { has_password: false, is_locked: false };

      case 'prepare_for_relaunch':
        return true;

      case 'was_launched_minimized':
        return false;

      case 'get_email_relay_config':
        return {
          enabled: false,
          smtp_host: '',
          smtp_port: 465,
          smtp_username: '',
          smtp_password: '',
          from_email: '',
          to_email: '',
          use_tls: true,
        };

      case 'get_collector_config':
        return {
          enabled: false,
          endpoint: '',
          token: '',
          device_id: 'mock-device',
          device_name: 'Browser Smoke',
          sync_interval_secs: 60,
        };

      case 'get_collector_sync_status':
        return { running: false, last_synced_at: null, pending_count: 0 };

      case 'get_mcp_config':
        return { enabled: false, port: 38470, auth_token: '' };

      case 'get_mcp_server_status':
        return { running: false, port: 38470, endpoint: 'http://127.0.0.1:38470/mcp' };

      case 'get_shortcut_config':
        return { toggle_window: 'Alt+V', quick_note: 'Alt+N' };

      case 'get_input_capture_status':
        return { enabled: false, supported: true, running: false };

      case 'get_chat_context_capture_status':
        return { enabled: false, mode: 'manual', supported: true };

      case 'get_clipboard_paused':
        return false;

      case 'plugin:app|version':
        return '0.8.0';

      case 'plugin:event|listen': {
        const eventName = args.event;
        const callbackId = args.handler;
        const listenerId = nextListenerId++;
        if (eventName && callbackId != null) {
          if (!pluginEventListeners.has(eventName)) {
            pluginEventListeners.set(eventName, new Map());
          }
          pluginEventListeners.get(eventName).set(listenerId, callbackId);
        }
        return listenerId;
      }

      case 'plugin:event|unlisten': {
        const eventName = args.event;
        const listenerId = args.eventId;
        if (eventName && pluginEventListeners.has(eventName)) {
          pluginEventListeners.get(eventName).delete(listenerId);
        }
        return null;
      }

      case 'plugin:event|emit': {
        if (args.event) {
          dispatchTauriEvent(args.event, args.payload);
        }
        return null;
      }
      case 'plugin:window|show':
      case 'plugin:window|hide':
      case 'plugin:window|close':
      case 'plugin:window|minimize':
      case 'plugin:window|unmaximize':
      case 'plugin:window|toggle_maximize':
      case 'plugin:window|set_focus':
      case 'plugin:window|set_size':
      case 'plugin:window|set_always_on_top':
        return null;

      case 'plugin:window|is_maximized':
        return false;

      case 'plugin:process|relaunch':
        window.location.reload();
        return true;

      default:
        return null;
    }
  };

  // Mock window.__TAURI_INTERNALS__
  window.__TAURI_INTERNALS__ = {
    invoke: mockInvoke,
    convertFileSrc: mockConvertFileSrc,
    transformCallback: (cb, once = false) => {
      const id = nextCallbackId++;
      tauriCallbacks.set(id, (...cbArgs) => {
        if (once) tauriCallbacks.delete(id);
        return cb?.(...cbArgs);
      });
      return id;
    },
    unregisterCallback: (id) => {
      tauriCallbacks.delete(id);
    },
    ipc: () => {},
    metadata: {
      currentWindow: { label: 'main' },
      currentWebview: { label: 'main' },
    },
  };

  // Mock window.__TAURI_EVENT_PLUGIN_INTERNALS__
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: () => {},
  };

  /** @type {any} */ (window).__QOLLECT_MOCK_PUSH_CLIPBOARD__ = (partialItem = {}) => {
    const items = loadMockItems();
    const nowTs = Math.floor(Date.now() / 1000);
    const nextItem = {
      id: partialItem.id || `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type_: 'text',
      content: '',
      user_note: '',
      is_pinned: false,
      workbench_id: 'default',
      is_favorite: false,
      created_at: nowTs,
      updated_at: nowTs,
      source_app: 'Chrome.exe',
      metadata: null,
      tags: '[]',
      ...partialItem,
    };
    const updated = [nextItem, ...items.filter((i) => i.id !== nextItem.id)];
    saveMockItems(updated);
    dispatchTauriEvent('clipboard-changed', { itemId: nextItem.id });
    return nextItem;
  };

  // Mock window.__TAURI__ global object
  window.__TAURI__ = {
    core: {
      invoke: mockInvoke,
      convertFileSrc: mockConvertFileSrc,
    },
    event: {
      listen: (event, handler) => {
        if (!eventListeners.has(event)) eventListeners.set(event, []);
        eventListeners.get(event).push(handler);
        return () => {
          const list = eventListeners.get(event) || [];
          eventListeners.set(event, list.filter((h) => h !== handler));
        };
      },
      emit: (event, payload) => {
        const list = eventListeners.get(event) || [];
        list.forEach((h) => h({ event, payload }));
      },
    },
    window: {
      getCurrentWindow: () => ({
        label: 'main',
        show: async () => {},
        hide: async () => {},
        close: async () => {},
        setFocus: async () => {},
        setSize: async () => {},
        getSize: async () => ({ width: 800, height: 600 }),
        isMinimized: async () => false,
      }),
    },
  };

  console.log('[BrowserMock] Shield activated successfully! Live mock data ready.');
}

export {};
