use crate::core::content_policy;
use crate::core::models::ClipboardItem;

const LOCAL_CODE_DETECT_MIN_CHARS: usize = 12;
const LOCAL_CODE_DETECT_MAX_CHARS: usize = 20_000;

/// Populate `item.code_language` locally for text items that do not already carry a language.
pub fn populate_local_code_language(item: &mut ClipboardItem) {
    if item.type_ != "text" || item.code_language.is_some() {
        return;
    }
    let Some(content) = item.content.as_deref() else {
        return;
    };
    item.code_language = detect_local_code_language(content);
}

/// Fast local heuristic code language detection without external models or blocking I/O.
pub fn detect_local_code_language(content: &str) -> Option<String> {
    let trimmed = content.trim();
    if trimmed.len() < LOCAL_CODE_DETECT_MIN_CHARS || trimmed.len() > LOCAL_CODE_DETECT_MAX_CHARS {
        return None;
    }

    let ascii_bytes = trimmed.as_bytes().iter().filter(|b| b.is_ascii()).count();
    if ascii_bytes == 0 {
        return None;
    }
    let non_ascii_ratio = 1.0f32 - (ascii_bytes as f32 / trimmed.len() as f32);
    if non_ascii_ratio > 0.35 {
        return None;
    }

    if !content_policy::looks_like_code_fast(trimmed) {
        return None;
    }

    let lower = trimmed.to_ascii_lowercase();
    let upper = trimmed.to_ascii_uppercase();

    if (trimmed.starts_with('{') || trimmed.starts_with('['))
        && serde_json::from_str::<serde_json::Value>(trimmed).is_ok()
    {
        return Some("json".to_string());
    }

    if looks_like_yaml(trimmed) {
        return Some("yaml".to_string());
    }

    if (upper.contains("SELECT ") && upper.contains(" FROM "))
        || upper.contains("INSERT INTO ")
        || upper.contains("UPDATE ")
        || upper.contains("DELETE FROM ")
        || upper.contains("CREATE TABLE ")
        || upper.contains("ALTER TABLE ")
    {
        return Some("sql".to_string());
    }

    if lower.contains("#!/bin/bash")
        || lower.contains("#!/usr/bin/env bash")
        || (lower.contains("echo ") && (lower.contains("$(") || lower.contains("fi\n")))
    {
        return Some("bash".to_string());
    }

    if lower.contains("<?xml")
        || lower.contains("<!doctype html")
        || lower.contains("<html")
        || (lower.contains("</") && lower.contains('>') && lower.contains('<'))
    {
        return Some("html".to_string());
    }

    if lower.contains("fn ")
        && (lower.contains("let ")
            || lower.contains("impl ")
            || lower.contains("pub ")
            || lower.contains("::"))
    {
        return Some("rust".to_string());
    }

    if lower.contains("package main") && lower.contains("func ") {
        return Some("go".to_string());
    }

    if lower.contains("def ")
        || (lower.contains("import ") && lower.contains(":\n") && lower.contains("\n    "))
    {
        return Some("python".to_string());
    }

    if lower.contains("interface ")
        || lower.contains("type ")
        || lower.contains(": string")
        || lower.contains(": number")
        || lower.contains(": boolean")
    {
        return Some("typescript".to_string());
    }

    if lower.contains("#include") || lower.contains("std::") || lower.contains("cout <<") {
        return Some("cpp".to_string());
    }

    if lower.contains("public class ")
        || lower.contains("private static ")
        || lower.contains("system.out.println(")
    {
        return Some("java".to_string());
    }

    if lower.contains("function ")
        || lower.contains("=>")
        || ((lower.contains("const ") || lower.contains("let ") || lower.contains("var "))
            && (lower.contains('=') || lower.contains(';')))
    {
        return Some("javascript".to_string());
    }

    None
}

pub fn looks_like_yaml(text: &str) -> bool {
    if (text.starts_with('{') && text.ends_with('}'))
        || (text.starts_with('[') && text.ends_with(']'))
    {
        return false;
    }

    if text.contains("</") || text.contains("<!DOCTYPE") || text.contains("<html") {
        return false;
    }

    let lines: Vec<&str> = text
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect();
    if lines.len() < 2 {
        return false;
    }

    let mut yaml_structural_lines = 0;
    for line in &lines {
        if *line == "---"
            || line.starts_with('#')
            || line.starts_with("- ")
            || (line.contains(':')
                && !line.starts_with("http://")
                && !line.starts_with("https://"))
        {
            yaml_structural_lines += 1;
        }
    }

    let ratio = yaml_structural_lines as f32 / lines.len() as f32;
    ratio >= 0.7 && lines.iter().any(|l| l.contains(':') || l.starts_with("- "))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_common_programming_languages_and_ignores_plain_prose() {
        assert_eq!(
            detect_local_code_language(r#"{"name":"qollect","version":1}"#).as_deref(),
            Some("json")
        );
        assert_eq!(
            detect_local_code_language("SELECT id, content FROM clipboard_items WHERE is_deleted = 0;")
                .as_deref(),
            Some("sql")
        );
        assert_eq!(
            detect_local_code_language("pub fn greet() {\n    let x = 1;\n    println!(\"{}\", x);\n}")
                .as_deref(),
            Some("rust")
        );
        assert_eq!(
            detect_local_code_language("const sum = (a, b) => a + b;").as_deref(),
            Some("javascript")
        );
        assert_eq!(
            detect_local_code_language("今天天气不错，下午三点开会讨论需求。"),
            None
        );
    }
}
