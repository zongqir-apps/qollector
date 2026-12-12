/// Checks if a text snippet is considered disposable micro noise.
///
/// Matches:
/// 1. Short snippets (<= 2 chars) composed entirely of routine text (ASCII alphanumeric,
///    standard punctuation, CJK basic characters/punctuation). Special symbols (e.g. ✓, →, ★, ℃, 🔥, ¥)
///    are preserved.
/// 2. Isolated pure digits of length 3~6 (e.g. 1234, 849201, 8080) with no other semantic context.
pub fn is_disposable_micro_noise(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }

    let chars: Vec<char> = trimmed.chars().collect();
    let len = chars.len();

    if len <= 2 {
        let all_routine = chars.iter().all(|&c| is_routine_text_char(c));
        if all_routine {
            return true;
        }
    }

    if (3..=6).contains(&len) && chars.iter().all(|c| c.is_ascii_digit()) {
        return true;
    }

    false
}

fn is_routine_text_char(c: char) -> bool {
    c.is_ascii_alphanumeric()
        || c.is_ascii_punctuation()
        || c.is_whitespace()
        || ('\u{4e00}'..='\u{9fff}').contains(&c)
        || ('\u{3400}'..='\u{4dbf}').contains(&c)
        || matches!(
            c,
            '，' | '。'
                | '、'
                | '；'
                | '：'
                | '？'
                | '！'
                | '“'
                | '”'
                | '‘'
                | '’'
                | '（'
                | '）'
                | '【'
                | '】'
                | '《'
                | '》'
                | '—'
                | '…'
        )
}

/// Determines if `new_text` is a cleaner, more canonical variant of `old_text`.
pub fn is_cleaner_text_variant(old_text: &str, new_text: &str) -> bool {
    if old_text == new_text {
        return false;
    }

    let old_trimmed = old_text.trim();
    let new_trimmed = new_text.trim();
    if old_trimmed != new_trimmed {
        return false;
    }

    let old_has_outer_ws =
        old_text.starts_with(char::is_whitespace) || old_text.ends_with(char::is_whitespace);
    let new_has_outer_ws =
        new_text.starts_with(char::is_whitespace) || new_text.ends_with(char::is_whitespace);

    if old_has_outer_ws && !new_has_outer_ws {
        return true;
    }

    if old_has_outer_ws && new_has_outer_ws && new_text.len() < old_text.len() {
        return true;
    }

    false
}

pub fn looks_like_code_fast(text: &str) -> bool {
    const CODE_KEYWORDS: [&str; 20] = [
        "=>", "->", "::", "//", "/*", "*/", "#include", "import ", "from ", "def ", "fn ",
        "func ", "class ", "const ", "let ", "var ", "return ", "select ", "create ", "alter ",
    ];
    if text.chars().any(|c| "{};=<>()[ ]".contains(c) && c != ' ') {
        return true;
    }

    if text.starts_with("---")
        || ((text.contains(":\n") || text.contains(": "))
            && (text.contains("\n  ") || text.contains("\n- ")))
    {
        return true;
    }

    let lower = text.to_ascii_lowercase();
    CODE_KEYWORDS.iter().any(|keyword| lower.contains(keyword))
}

/// Evaluates whether an AI-generated title should be accepted and saved to item metadata.
pub fn should_apply_ai_title(content: &str) -> bool {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return false;
    }

    if trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("file://")
        || trimmed.starts_with('/')
        || (trimmed.len() > 3
            && trimmed.as_bytes()[1] == b':'
            && (trimmed.as_bytes()[2] == b'\\' || trimmed.as_bytes()[2] == b'/'))
    {
        return false;
    }

    let has_letters = trimmed.chars().any(char::is_alphabetic);
    if !has_letters {
        return false;
    }

    let non_empty_lines: Vec<&str> = trimmed
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();

    let line_count = non_empty_lines.len();
    let is_code_like = looks_like_code_fast(trimmed)
        || trimmed.contains(";\n")
        || trimmed.contains("{\n");

    if is_code_like {
        if line_count >= 3 {
            return true;
        }
        let first_line = non_empty_lines.first().copied().unwrap_or("");
        let is_structural_def = first_line.starts_with("def ")
            || first_line.starts_with("fn ")
            || first_line.starts_with("function ")
            || first_line.starts_with("pub fn ")
            || first_line.starts_with("async fn ")
            || first_line.starts_with("class ")
            || first_line.to_ascii_uppercase().starts_with("SELECT ");
        return is_structural_def;
    }

    let cjk_count = trimmed
        .chars()
        .filter(|c| ('\u{4e00}'..='\u{9fff}').contains(c) || ('\u{3400}'..='\u{4dbf}').contains(c))
        .count();
    if cjk_count > 0 {
        return cjk_count >= 10;
    }

    trimmed.chars().count() >= 25
}

/// Fast pre-flight check to detect potential credentials or sensitive tokens.
pub fn is_sensitive_credential_candidate(content: &str) -> bool {
    let trimmed = content.trim();
    trimmed.starts_with("-----BEGIN ")
        || trimmed.starts_with("eyJhbGciOi")
        || trimmed.starts_with("AKIA")
        || trimmed.starts_with("ghp_")
        || trimmed.starts_with("glpat-")
        || trimmed.starts_with("sk-")
        || trimmed.starts_with("Bearer ")
}

/// Pre-flight guard determining if a text snippet qualifies for AI enrichment.
pub fn should_trigger_ai_enrichment(content: &str) -> bool {
    if is_sensitive_credential_candidate(content) {
        return false;
    }
    should_apply_ai_title(content)
}
