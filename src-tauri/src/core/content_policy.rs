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

    if trimmed.contains("://")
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

fn is_secret_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | '/' | '+' | '=')
}

fn contains_prefixed_token(content: &str, prefix: &str, min_tail_len: usize) -> bool {
    let mut search_start = 0usize;
    while let Some(rel) = content[search_start..].find(prefix) {
        let start = search_start + rel;
        let prev_char = content[..start].chars().next_back();
        let boundary_ok = prev_char.map(|c| !c.is_ascii_alphanumeric()).unwrap_or(true);
        if boundary_ok {
            let tail = &content[start + prefix.len()..];
            let tail_len = tail.chars().take_while(|&c| is_secret_token_char(c)).count();
            if tail_len >= min_tail_len {
                return true;
            }
        }
        search_start = start + prefix.len();
    }
    false
}

fn contains_aws_access_key(content: &str) -> bool {
    for prefix in ["AKIA", "ASIA"] {
        let mut search_start = 0usize;
        while let Some(rel) = content[search_start..].find(prefix) {
            let start = search_start + rel;
            let prev_ok = content[..start]
                .chars()
                .next_back()
                .map(|c| !c.is_ascii_alphanumeric())
                .unwrap_or(true);
            if prev_ok {
                let tail = &content[start + prefix.len()..];
                let alnum_count = tail
                    .chars()
                    .take_while(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
                    .count();
                if alnum_count == 16 {
                    let after = tail.chars().nth(16);
                    if after.map(|c| !c.is_ascii_alphanumeric()).unwrap_or(true) {
                        return true;
                    }
                }
            }
            search_start = start + prefix.len();
        }
    }
    false
}

fn contains_auth_header_secret(content: &str, scheme_lower: &str, min_token_len: usize) -> bool {
    let bytes = content.as_bytes();
    let scheme_bytes = scheme_lower.as_bytes();
    if bytes.len() <= scheme_bytes.len() {
        return false;
    }
    let mut i = 0usize;
    while i + scheme_bytes.len() < bytes.len() {
        if bytes[i..i + scheme_bytes.len()].eq_ignore_ascii_case(scheme_bytes) {
            let next_byte = bytes[i + scheme_bytes.len()];
            let sep_ok = matches!(next_byte, b' ' | b'\t');
            let prev_ok = if i == 0 {
                true
            } else {
                content[..i]
                    .chars()
                    .next_back()
                    .map(|c| !c.is_ascii_alphanumeric())
                    .unwrap_or(true)
            };
            if sep_ok && prev_ok {
                let after_scheme =
                    content[i + scheme_bytes.len()..].trim_start_matches([' ', '\t']);
                let token_len = after_scheme
                    .chars()
                    .take_while(|&c| is_secret_token_char(c))
                    .count();
                if token_len >= min_token_len {
                    return true;
                }
            }
        }
        i += 1;
    }
    false
}

fn is_base64url_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '=')
}

fn contains_jwt_token(content: &str) -> bool {
    let mut search_start = 0usize;
    while let Some(rel) = content[search_start..].find("eyJ") {
        let start = search_start + rel;
        let prev_ok = content[..start]
            .chars()
            .next_back()
            .map(|c| !c.is_ascii_alphanumeric())
            .unwrap_or(true);
        if prev_ok {
            let candidate: String = content[start..]
                .chars()
                .take_while(|&c| is_base64url_char(c) || c == '.')
                .collect();
            let parts: Vec<&str> = candidate.split('.').collect();
            if parts.len() == 3
                && parts[0].len() >= 10
                && parts[1].starts_with("eyJ")
                && parts[1].len() >= 10
                && parts[2].len() >= 10
            {
                return true;
            }
        }
        search_start = start + 3;
    }
    false
}

fn contains_credentialed_uri(content: &str) -> bool {
    let mut search_start = 0usize;
    while let Some(rel) = content[search_start..].find("://") {
        let after = &content[search_start + rel + 3..];
        let authority_end = after
            .find(|c: char| matches!(c, '/' | '?' | '#' | ' ' | '\t' | '\r' | '\n' | '"' | '\''))
            .unwrap_or(after.len());
        let authority = &after[..authority_end];
        if let Some(at_pos) = authority.rfind('@') {
            let userinfo = &authority[..at_pos];
            if let Some(colon_pos) = userinfo.find(':') {
                let password = &userinfo[colon_pos + 1..];
                if !password.is_empty() {
                    return true;
                }
            }
        }
        search_start += rel + 3;
    }
    false
}

/// Fast pre-flight check to detect potential credentials or sensitive tokens,
/// including secrets embedded inside multi-line snippets (e.g. `.env`, curl, YAML, PEM).
pub fn is_sensitive_credential_candidate(content: &str) -> bool {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return false;
    }

    // Whole-string legacy prefix checks
    let lower_head = trimmed
        .chars()
        .take(16)
        .collect::<String>()
        .to_ascii_lowercase();
    if trimmed.starts_with("-----BEGIN ")
        || trimmed.starts_with("eyJhbGciOi")
        || trimmed.starts_with("AKIA")
        || trimmed.starts_with("ghp_")
        || trimmed.starts_with("glpat-")
        || trimmed.starts_with("sk-")
        || lower_head.starts_with("bearer ")
        || lower_head.starts_with("bearer\t")
    {
        return true;
    }

    // Embedded multi-line PEM or PGP private keys
    if trimmed.contains("-----BEGIN ")
        && (trimmed.contains("PRIVATE KEY-----") || trimmed.contains("PRIVATE KEY BLOCK-----"))
    {
        return true;
    }

    // Embedded AWS access keys, JWTs (any header field order), and credentialed DB/service URIs
    if contains_aws_access_key(trimmed)
        || contains_jwt_token(trimmed)
        || contains_credentialed_uri(trimmed)
    {
        return true;
    }

    // Embedded JWTs, GitHub/GitLab/OpenAI/Anthropic/Stripe/Slack tokens
    const TOKEN_PREFIXES: [(&str, usize); 13] = [
        ("eyJhbGciOi", 20),
        ("ghp_", 20),
        ("gho_", 20),
        ("ghu_", 20),
        ("ghs_", 20),
        ("ghr_", 20),
        ("github_pat_", 20),
        ("glpat-", 16),
        ("sk-", 16),
        ("sk_live_", 16),
        ("sk_test_", 16),
        ("rk_live_", 16),
        ("xoxb-", 16),
    ];
    if TOKEN_PREFIXES
        .iter()
        .any(|(prefix, min_len)| contains_prefixed_token(trimmed, prefix, *min_len))
    {
        return true;
    }

    // Embedded Authorization: Bearer/Basic secrets (ASCII case-insensitive for HTTP/2 headers)
    if contains_auth_header_secret(trimmed, "bearer", 16)
        || contains_auth_header_secret(trimmed, "basic", 8)
    {
        return true;
    }

    false
}

/// Pre-flight guard determining if a text snippet qualifies for AI enrichment.
pub fn should_trigger_ai_enrichment(content: &str) -> bool {
    if is_sensitive_credential_candidate(content) {
        return false;
    }
    should_apply_ai_title(content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_embedded_multiline_credentials_and_tokens() {
        assert!(is_sensitive_credential_candidate(
            "OPENAI_API_KEY=sk-proj-1234567890abcdef1234567890\nENV=prod"
        ));
        assert!(is_sensitive_credential_candidate(
            "export GITHUB_TOKEN=ghp_1234567890abcdef1234567890abcdef1234"
        ));
        assert!(is_sensitive_credential_candidate(
            "aws_access_key_id = AKIAIOSFODNN7EXAMPLE"
        ));
        assert!(is_sensitive_credential_candidate(
            "key:\n-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----"
        ));
        assert!(is_sensitive_credential_candidate(
            "curl -H 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.aaa.bbb' https://api.example.com"
        ));
        assert!(!is_sensitive_credential_candidate(
            "Regular project meeting notes discussing Bearer auth concepts and sk-1 item codes."
        ));
    }
}
