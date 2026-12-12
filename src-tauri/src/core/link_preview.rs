use url::Host;

const LINK_PREVIEW_MAX_BYTES: usize = 262_144;

pub fn extract_link_preview_title_from_metadata(metadata_json: &str) -> Option<String> {
    let value = serde_json::from_str::<serde_json::Value>(metadata_json).ok()?;
    let title = value
        .get("link_preview")
        .and_then(|v| v.get("title"))
        .and_then(|v| v.as_str())?
        .trim();
    if title.is_empty() {
        None
    } else {
        Some(title.to_string())
    }
}

pub fn merge_link_preview_metadata(
    metadata_json: Option<&str>,
    title: &str,
    url: &str,
) -> Option<String> {
    let mut value = if let Some(raw) = metadata_json {
        serde_json::from_str::<serde_json::Value>(raw).ok()?
    } else {
        serde_json::json!({})
    };

    let object = value.as_object_mut()?;
    object.insert(
        "link_preview".to_string(),
        serde_json::json!({
            "title": title,
            "url": url,
            "fetched_at": chrono::Utc::now().timestamp(),
        }),
    );
    Some(value.to_string())
}

pub async fn fetch_link_title(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url).ok()?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return None;
    }
    if is_local_or_private_host(&parsed) {
        return None;
    }

    let client = crate::http_client::client();

    let mut response = client
        .get(parsed)
        .header(
            reqwest::header::ACCEPT,
            "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
        )
        .send()
        .await
        .ok()?;

    if !response.status().is_success() {
        return None;
    }

    if let Some(content_type) = response.headers().get(reqwest::header::CONTENT_TYPE) {
        if let Ok(value) = content_type.to_str() {
            let normalized = value.to_ascii_lowercase();
            if !normalized.contains("text/html") && !normalized.contains("application/xhtml+xml") {
                return None;
            }
        }
    }

    let mut bytes = Vec::with_capacity(8192);
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                let remaining = LINK_PREVIEW_MAX_BYTES.saturating_sub(bytes.len());
                if remaining == 0 {
                    break;
                }
                if chunk.len() > remaining {
                    bytes.extend_from_slice(&chunk[..remaining]);
                    break;
                }
                bytes.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(_) => return None,
        }
    }

    if bytes.is_empty() {
        return None;
    }

    let html = String::from_utf8_lossy(&bytes);
    extract_title_from_html(&html)
}

pub fn is_local_or_private_host(parsed: &url::Url) -> bool {
    match parsed.host() {
        Some(Host::Ipv4(ip)) => {
            ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_broadcast()
                || ip.is_documentation()
                || ip.is_unspecified()
        }
        Some(Host::Ipv6(ip)) => ip.is_loopback() || ip.is_unique_local() || ip.is_unspecified(),
        Some(Host::Domain(domain)) => {
            let host = domain.to_ascii_lowercase();
            host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local")
        }
        None => true,
    }
}

pub fn extract_title_from_html(html: &str) -> Option<String> {
    extract_meta_title(html, "property", "og:title")
        .or_else(|| extract_meta_title(html, "name", "twitter:title"))
        .or_else(|| extract_title_tag(html))
        .and_then(|title| normalize_link_title(&title))
}

fn extract_meta_title(html: &str, attr_name: &str, attr_value: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut offset = 0usize;

    while let Some(meta_rel) = lower[offset..].find("<meta") {
        let start = offset + meta_rel;
        let Some(end_rel) = lower[start..].find('>') else {
            break;
        };
        let end = start + end_rel + 1;

        let tag = &html[start..end];
        let attr = extract_attribute(tag, attr_name);
        if attr
            .as_deref()
            .map(|value| value.eq_ignore_ascii_case(attr_value))
            .unwrap_or(false)
        {
            if let Some(content) = extract_attribute(tag, "content") {
                return Some(content);
            }
        }
        offset = end;
    }

    None
}

fn extract_title_tag(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let title_start = lower.find("<title")?;
    let title_open_end_rel = lower[title_start..].find('>')?;
    let content_start = title_start + title_open_end_rel + 1;
    let title_end_rel = lower[content_start..].find("</title>")?;
    let content_end = content_start + title_end_rel;
    Some(html[content_start..content_end].to_string())
}

fn extract_attribute(tag: &str, attr_name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let pattern = format!("{}=", attr_name.to_ascii_lowercase());
    let start = lower.find(&pattern)? + pattern.len();
    let bytes = tag.as_bytes();

    let mut i = start;
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    if i >= bytes.len() {
        return None;
    }

    let quote = bytes[i];
    if quote == b'"' || quote == b'\'' {
        let value_start = i + 1;
        let mut value_end = value_start;
        while value_end < bytes.len() && bytes[value_end] != quote {
            value_end += 1;
        }
        return Some(tag[value_start..value_end].to_string());
    }

    let value_start = i;
    let mut value_end = value_start;
    while value_end < bytes.len()
        && !bytes[value_end].is_ascii_whitespace()
        && bytes[value_end] != b'>'
    {
        value_end += 1;
    }
    Some(tag[value_start..value_end].to_string())
}

fn normalize_link_title(raw: &str) -> Option<String> {
    let decoded = raw
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ");
    let collapsed = decoded.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim();
    if trimmed.is_empty() {
        return None;
    }
    let max_len = 180usize;
    if trimmed.chars().count() > max_len {
        let clipped = trimmed.chars().take(max_len).collect::<String>();
        return Some(clipped);
    }
    Some(trimmed.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_local_and_private_hosts_for_ssrf_safety() {
        assert!(is_local_or_private_host(&url::Url::parse("http://127.0.0.1:8080").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://192.168.1.10/admin").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://10.0.0.1/status").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://localhost:3000").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://nas.local/").unwrap()));
        assert!(!is_local_or_private_host(&url::Url::parse("https://github.com/").unwrap()));
    }

    #[test]
    fn extracts_og_title_before_title_tag_and_decodes_entities() {
        let html = r#"
            <html><head>
              <title>Fallback Title</title>
              <meta property="og:title" content="Qollect &amp; Rust &#39;Clipboard&#39;" />
            </head></html>
        "#;
        assert_eq!(
            extract_title_from_html(html).as_deref(),
            Some("Qollect & Rust 'Clipboard'")
        );

        let fallback = "<html><head><title>  中文标题\n  详情页 </title></head></html>";
        assert_eq!(
            extract_title_from_html(fallback).as_deref(),
            Some("中文标题 详情页")
        );
    }
}
