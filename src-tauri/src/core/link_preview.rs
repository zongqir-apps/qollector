use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;
use url::Host;

const LINK_PREVIEW_MAX_BYTES: usize = 262_144;
const MAX_REDIRECT_HOPS: usize = 3;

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
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return None;
    }
    let normalized = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("https://{}", trimmed)
    };
    let mut current_url = url::Url::parse(&normalized).ok()?;

    for _hop in 0..=MAX_REDIRECT_HOPS {
        let scheme = current_url.scheme();
        if scheme != "http" && scheme != "https" {
            return None;
        }
        if is_local_or_private_host(&current_url) {
            return None;
        }

        let host_str = current_url.host_str()?;
        let port = current_url.port_or_known_default()?;

        // Resolve DNS up-front and verify EVERY resolved IP is public before connecting,
        // then pin the validated addresses into reqwest so DNS rebinding cannot pivot into
        // loopback / LAN / cloud-metadata addresses.
        let resolved_addrs: Vec<SocketAddr> = match current_url.host()? {
            Host::Ipv4(v4) => vec![SocketAddr::new(IpAddr::V4(v4), port)],
            Host::Ipv6(v6) => vec![SocketAddr::new(IpAddr::V6(v6), port)],
            Host::Domain(domain) => tokio::net::lookup_host((domain, port))
                .await
                .ok()?
                .collect(),
        };
        if resolved_addrs.is_empty()
            || resolved_addrs
                .iter()
                .any(|addr| is_local_or_private_ip(addr.ip()))
        {
            return None;
        }

        let mut builder = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .connect_timeout(Duration::from_secs(5))
            .user_agent("Qollect/1.0");
        if matches!(current_url.host(), Some(Host::Domain(_))) {
            builder = builder.resolve_to_addrs(host_str, &resolved_addrs);
        }
        let client = builder.build().ok()?;

        let mut response = client
            .get(current_url.clone())
            .header(
                reqwest::header::ACCEPT,
                "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
            )
            .send()
            .await
            .ok()?;

        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())?;
            current_url = current_url.join(location).ok()?;
            continue;
        }

        if !response.status().is_success() {
            return None;
        }

        if let Some(content_type) = response.headers().get(reqwest::header::CONTENT_TYPE) {
            if let Ok(value) = content_type.to_str() {
                let normalized = value.to_ascii_lowercase();
                if !normalized.contains("text/html")
                    && !normalized.contains("application/xhtml+xml")
                {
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
        return extract_title_from_html(&html);
    }

    None
}

pub fn is_local_or_private_ipv4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    let is_cgnat = octets[0] == 100 && (octets[1] & 0b1100_0000) == 64;
    let is_ietf_protocol = octets[0] == 192 && octets[1] == 0 && octets[2] == 0;
    let is_benchmarking = octets[0] == 198 && (octets[1] == 18 || octets[1] == 19);
    let is_this_network = octets[0] == 0;
    let is_future_reserved = octets[0] >= 240;

    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_unspecified()
        || ip.is_multicast()
        || is_cgnat
        || is_ietf_protocol
        || is_benchmarking
        || is_this_network
        || is_future_reserved
}

pub fn is_local_or_private_ipv6(ip: Ipv6Addr) -> bool {
    if ip.is_loopback() || ip.is_unique_local() || ip.is_unspecified() || ip.is_multicast() {
        return true;
    }
    // Covers both IPv4-mapped (::ffff:0:0/96) and legacy IPv4-compatible (::/96) addresses
    if let Some(v4) = ip.to_ipv4_mapped().or_else(|| ip.to_ipv4()) {
        return is_local_or_private_ipv4(v4);
    }
    let segs = ip.segments();
    let seg0 = segs[0];
    let is_link_local = (seg0 & 0xffc0) == 0xfe80;
    let is_site_local = (seg0 & 0xffc0) == 0xfec0;
    // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
    let is_nat64 = seg0 == 0x0064 && segs[1] == 0xff9b;
    // IPv4-translated (::ffff:0:0:0/96 -> segments [0, 0, 0, 0, 0xffff, 0, hi, lo])
    let is_ipv4_translated =
        seg0 == 0 && segs[1] == 0 && segs[2] == 0 && segs[3] == 0 && segs[4] == 0xffff && segs[5] == 0;
    // 6to4 (2002::/16) embeds an IPv4 address in segments 1..=2
    if seg0 == 0x2002 {
        let embedded = Ipv4Addr::new(
            (segs[1] >> 8) as u8,
            (segs[1] & 0xff) as u8,
            (segs[2] >> 8) as u8,
            (segs[2] & 0xff) as u8,
        );
        if is_local_or_private_ipv4(embedded) {
            return true;
        }
    }
    // Teredo (2001:0::/32), benchmarking (2001:2::/48), documentation (2001:db8::/32), discard (100::/64)
    let is_teredo = seg0 == 0x2001 && segs[1] == 0x0000;
    let is_benchmarking = seg0 == 0x2001 && segs[1] == 0x0002 && segs[2] == 0x0000;
    let is_documentation = seg0 == 0x2001 && segs[1] == 0x0db8;
    let is_discard = seg0 == 0x0100 && segs[1] == 0 && segs[2] == 0 && segs[3] == 0;

    is_link_local
        || is_site_local
        || is_nat64
        || is_ipv4_translated
        || is_teredo
        || is_benchmarking
        || is_documentation
        || is_discard
}

pub fn is_local_or_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_local_or_private_ipv4(v4),
        IpAddr::V6(v6) => is_local_or_private_ipv6(v6),
    }
}

pub fn is_local_or_private_host(parsed: &url::Url) -> bool {
    match parsed.host() {
        Some(Host::Ipv4(ip)) => is_local_or_private_ipv4(ip),
        Some(Host::Ipv6(ip)) => is_local_or_private_ipv6(ip),
        Some(Host::Domain(domain)) => {
            let host = domain.trim_end_matches('.').to_ascii_lowercase();
            host.is_empty()
                || host == "localhost"
                || host == "metadata"
                || host.ends_with(".localhost")
                || host.ends_with(".local")
                || host.ends_with(".internal")
                || host.ends_with(".lan")
                || !host.contains('.')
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
        assert!(is_local_or_private_host(&url::Url::parse("http://localhost.:3000").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://nas.local/").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://100.64.0.1/").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://169.254.169.254/latest/meta-data/").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://[::1]/").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://[::ffff:127.0.0.1]/").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://[::ffff:169.254.169.254]/").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://[fe80::1]/").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://[fd00:ec2::254]/").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://metadata.google.internal/").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://router.lan/").unwrap()));
        assert!(is_local_or_private_host(&url::Url::parse("http://intranet/").unwrap()));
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
