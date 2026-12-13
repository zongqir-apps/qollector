use jieba_rs::Jieba;
use std::sync::LazyLock;

static JIEBA: LazyLock<Jieba> = LazyLock::new(Jieba::new);

/// Cap per-field text length sent to Jieba for FTS5 indexing so multi-megabyte
/// minified logs/base64 blobs cannot bloat `clipboard_fts` or stall inserts.
const MAX_FTS_INDEX_BYTES: usize = 65_536;

/// Pre-warm the global Jieba dictionary on a background thread during app startup
/// so the very first user search never pays the ~150-500ms cold-init latency.
pub fn prewarm() {
    let _ = &*JIEBA;
}

fn truncate_for_fts(text: &str) -> &str {
    if text.len() <= MAX_FTS_INDEX_BYTES {
        return text;
    }
    let mut end = MAX_FTS_INDEX_BYTES;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// Tokenize text for FTS5 indexing: segment with jieba, join with spaces.
/// For CJK tokens longer than 1 char, also emit individual characters
/// so that single-character searches can match.
pub fn tokenize(text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let bounded = truncate_for_fts(text);
    let words = JIEBA.cut(bounded, true);
    let mut tokens = Vec::new();
    for w in words {
        let w = w.trim();
        if w.is_empty() {
            continue;
        }
        tokens.push(w.to_string());
        // For multi-char CJK words, also index individual characters
        let chars: Vec<char> = w.chars().collect();
        if chars.len() > 1 && chars.iter().any(|c| is_cjk(*c)) {
            for ch in &chars {
                tokens.push(ch.to_string());
            }
        }
    }
    tokens.join(" ")
}

fn is_cjk(c: char) -> bool {
    matches!(c,
        '\u{4E00}'..='\u{9FFF}'
        | '\u{3400}'..='\u{4DBF}'
        | '\u{F900}'..='\u{FAFF}'
    )
}

/// Tokenize a search query into an FTS5 MATCH expression.
/// Each token uses prefix matching ("token"*) so that a single character
/// like "拖" can match longer words like "拖曳" or "拖拽".
/// Pure-punctuation tokens (e.g. `-`, `+`, `.`, `/`) are stripped because SQLite
/// FTS5 `unicode61` does not index standalone punctuation; keeping them caused
/// queries like `C++`, `foo-bar`, `v0.7.15`, or URLs to return 0 rows.
pub fn tokenize_for_query(query: &str) -> String {
    if query.is_empty() {
        return String::new();
    }
    let words = JIEBA.cut(query, true);
    let tokens: Vec<String> = words
        .into_iter()
        .map(str::trim)
        // Require characters indexed by SQLite FTS5 unicode61 (letters or ASCII digits),
        // excluding Unicode Other_Number symbols like ①/²/½ which unicode61 treats as separators.
        .filter(|w| !w.is_empty() && w.chars().any(|c| c.is_alphabetic() || c.is_ascii_digit()))
        .map(|w| format!("\"{}\"*", w.replace('"', "\"\"")))
        .collect();
    if tokens.is_empty() {
        return String::new();
    }
    tokens.join(" AND ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_standalone_punctuation_tokens_for_fts_queries() {
        let q = tokenize_for_query("foo-bar v0.7.15");
        assert!(!q.contains("\"-\"*"));
        assert!(!q.contains("\".\"*"));
        assert!(q.contains("\"foo\"*"));
        assert!(q.contains("\"bar\"*"));

        let cpp = tokenize_for_query("C++");
        assert!(!cpp.contains("\"+\"*"));
        assert!(!cpp.is_empty());
        assert!(cpp.contains('C'));

        let plus = tokenize_for_query("alpha + beta / gamma");
        assert!(!plus.contains("\"+\"*"));
        assert!(!plus.contains("\"/\"*"));
        assert!(plus.contains("\"alpha\"*"));
        assert!(plus.contains("\"beta\"*"));
        assert!(plus.contains("\"gamma\"*"));

        assert_eq!(tokenize_for_query("--->"), "");
    }

    #[test]
    fn truncates_oversized_multibyte_text_safely_on_utf8_boundary() {
        let huge = "剪贴板测试内容".repeat(5000); // > 100 KB of 3-byte UTF-8 chars
        assert!(huge.len() > MAX_FTS_INDEX_BYTES);
        let sliced = truncate_for_fts(&huge);
        assert!(sliced.len() <= MAX_FTS_INDEX_BYTES);
        assert!(sliced.is_char_boundary(sliced.len()));
        assert!(!tokenize(&huge).is_empty());
    }
}
