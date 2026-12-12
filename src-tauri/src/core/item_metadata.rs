const MAX_AI_FILENAME_STEM_CHARS: usize = 64;

/// Sanitize an AI-generated title into a safe cross-platform filename stem
/// (stripping invalid Windows characters, control chars, leading dots, and reserved device names).
pub fn sanitize_ai_filename_stem(raw: &str) -> Option<String> {
    let mut stem: String = raw
        .trim()
        .chars()
        .map(|ch| {
            if ch.is_control()
                || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
            {
                '_'
            } else {
                ch
            }
        })
        .collect();

    stem = stem.split_whitespace().collect::<Vec<_>>().join(" ");
    stem = stem
        .trim_matches(|c: char| c == ' ' || c == '.')
        .to_string();
    while stem.starts_with('.') {
        stem.remove(0);
    }

    if stem.is_empty() {
        return None;
    }

    stem = stem
        .chars()
        .take(MAX_AI_FILENAME_STEM_CHARS)
        .collect::<String>();
    stem = stem
        .trim_matches(|c: char| c == ' ' || c == '.')
        .to_string();

    if stem.is_empty() {
        return None;
    }

    let reserved = [
        "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
        "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
    ];
    if reserved.contains(&stem.to_ascii_lowercase().as_str()) {
        stem.push_str("_file");
    }

    Some(stem)
}

pub fn merge_ai_naming_metadata(metadata_json: Option<&str>, title: &str) -> Option<String> {
    let trimmed_title = title.trim();
    if trimmed_title.is_empty() {
        return None;
    }
    let filename_stem = sanitize_ai_filename_stem(trimmed_title)?;

    let mut value = metadata_json
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
        .unwrap_or_else(|| serde_json::json!({}));

    let object = value.as_object_mut()?;
    let mut naming = object
        .get("naming")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();

    naming.insert(
        "title".to_string(),
        serde_json::Value::String(trimmed_title.to_string()),
    );
    naming.insert(
        "filename_stem".to_string(),
        serde_json::Value::String(filename_stem),
    );
    naming.insert(
        "source".to_string(),
        serde_json::Value::String("ai".to_string()),
    );

    object.insert("naming".to_string(), serde_json::Value::Object(naming));
    Some(value.to_string())
}

pub fn merge_ai_retrieval_metadata(
    metadata_json: Option<&str>,
    summary: Option<&str>,
    queries: &[String],
) -> Option<String> {
    let valid_summary = summary.map(str::trim).filter(|s| !s.is_empty());
    let valid_queries: Vec<String> = queries
        .iter()
        .map(|q| q.trim().to_string())
        .filter(|q| !q.is_empty() && !q.eq_ignore_ascii_case("none"))
        .collect();

    if valid_summary.is_none() && valid_queries.is_empty() {
        return None;
    }

    let mut value = metadata_json
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
        .unwrap_or_else(|| serde_json::json!({}));

    let object = value.as_object_mut()?;
    let mut retrieval = object
        .get("ai_retrieval")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();

    if let Some(s) = valid_summary {
        retrieval.insert("summary".to_string(), serde_json::Value::String(s.to_string()));
    }

    if !valid_queries.is_empty() {
        retrieval.insert("queries".to_string(), serde_json::json!(valid_queries));
    }

    object.insert(
        "ai_retrieval".to_string(),
        serde_json::Value::Object(retrieval),
    );
    Some(value.to_string())
}

pub fn merge_translation_metadata(
    metadata_json: Option<&str>,
    source_lang: &str,
    target_lang: &str,
    translated_text: &str,
    model: &str,
) -> Option<String> {
    let trimmed_text = translated_text.trim();
    if trimmed_text.is_empty() {
        return None;
    }

    let mut value = metadata_json
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
        .unwrap_or_else(|| serde_json::json!({}));

    let object = value.as_object_mut()?;
    let translation = serde_json::json!({
        "source_lang": source_lang,
        "target_lang": target_lang,
        "text": trimmed_text,
        "model": model,
        "updated_at": chrono::Utc::now().timestamp(),
    });

    object.insert("translation".to_string(), translation);
    Some(value.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_windows_reserved_and_unsafe_filename_stems() {
        assert_eq!(sanitize_ai_filename_stem("CON").as_deref(), Some("CON_file"));
        assert_eq!(
            sanitize_ai_filename_stem("..report:a/b?c*..").as_deref(),
            Some("report_a_b_c_")
        );
        assert_eq!(sanitize_ai_filename_stem("   ...  "), None);
    }

    #[test]
    fn merges_ai_naming_retrieval_and_translation_preserving_existing_keys() {
        let base = r#"{"existing":true}"#;
        let with_naming = merge_ai_naming_metadata(Some(base), "Quarterly Plan").unwrap();
        let with_ret = merge_ai_retrieval_metadata(
            Some(&with_naming),
            Some("Q3 plan summary"),
            &["q3".to_string(), "none".to_string()],
        )
        .unwrap();
        let with_trans =
            merge_translation_metadata(Some(&with_ret), "en", "zh-CN", "季度计划", "gpt").unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&with_trans).unwrap();
        assert_eq!(parsed["existing"], true);
        assert_eq!(parsed["naming"]["title"], "Quarterly Plan");
        assert_eq!(parsed["ai_retrieval"]["queries"], serde_json::json!(["q3"]));
        assert_eq!(parsed["translation"]["text"], "季度计划");
    }
}
