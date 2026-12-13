use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;
use url::{Host, Url};

/// Returns true when an IPv4 address is unspecified (`0.0.0.0/8`), link-local/metadata
/// (`169.254.0.0/16`), multicast, or broadcast.
pub fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
    ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_multicast()
        || ip.is_broadcast()
        || ip.octets()[0] == 0
}

/// Returns true when an IPv6 address is unspecified (`::`), multicast, link-local (`fe80::/10`),
/// AWS IPv6 IMDS (`fd00:ec2::/32`), or an IPv4-mapped/compatible wrapper around a blocked IPv4.
/// Loopback (`::1`) is intentionally checked BEFORE `to_ipv4()` because `::1.to_ipv4()` yields
/// `Some(0.0.0.1)` in Rust's standard library.
pub fn is_blocked_ipv6(ip: Ipv6Addr) -> bool {
    if ip.is_unspecified() || ip.is_multicast() {
        return true;
    }
    if ip.is_loopback() {
        return false;
    }
    let segs = ip.segments();
    if (segs[0] & 0xffc0) == 0xfe80 || (segs[0] == 0xfd00 && segs[1] == 0x0ec2) {
        return true;
    }
    if let Some(v4) = ip.to_ipv4_mapped().or_else(|| ip.to_ipv4()) {
        return is_blocked_ipv4(v4);
    }
    false
}

pub fn is_blocked_ssrf_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_blocked_ipv4(v4),
        IpAddr::V6(v6) => is_blocked_ipv6(v6),
    }
}

pub fn is_loopback_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback(),
        IpAddr::V6(v6) => {
            v6.is_loopback()
                || v6
                    .to_ipv4_mapped()
                    .or_else(|| v6.to_ipv4())
                    .is_some_and(|v4| v4.is_loopback())
        }
    }
}

pub fn is_blocked_metadata_domain(domain: &str) -> bool {
    let host = domain.trim_end_matches('.').to_ascii_lowercase();
    matches!(
        host.as_str(),
        "metadata.google.internal"
            | "metadata.goog"
            | "metadata.azure.internal"
            | "metadata"
            | "instance-data"
    )
}

pub fn is_internal_mcp_port(port: u16) -> bool {
    (38470..=38475).contains(&port)
}

pub fn validate_resolved_endpoint_ip(
    scheme: &str,
    ip: IpAddr,
    port: u16,
    allow_loopback_http: bool,
) -> Result<(), String> {
    if is_blocked_ssrf_ip(ip) {
        return Err("Blocked unspecified, link-local, multicast, or cloud metadata IP".to_string());
    }
    let loopback = is_loopback_ip(ip);
    if loopback && is_internal_mcp_port(port) {
        return Err(format!(
            "Blocked internal Qollect MCP loopback port {}",
            port
        ));
    }
    if scheme == "http" && !(allow_loopback_http && loopback) {
        return Err(
            "Remote HTTP endpoints must use https:// (http:// is allowed for loopback only)"
                .to_string(),
        );
    }
    Ok(())
}

/// Resolve DNS up-front, validate EVERY returned IP against SSRF/metadata/unspecified/MCP-port
/// policies, and pin the validated socket addresses into a `reqwest::Client` with `.no_proxy()`
/// and redirects disabled so neither DNS rebinding nor environment proxies can bypass checks.
pub async fn build_pinned_client_for_url(
    url_str: &str,
    timeout: Duration,
    connect_timeout: Duration,
    allow_loopback_http: bool,
) -> Result<reqwest::Client, String> {
    let parsed = Url::parse(url_str).map_err(|e| format!("Invalid URL: {}", e))?;
    let scheme = parsed.scheme();
    if scheme != "https" && scheme != "http" {
        return Err(format!("Unsupported URL scheme: {}", scheme));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URL must not contain embedded credentials".to_string());
    }
    let host_str = parsed
        .host_str()
        .ok_or_else(|| "URL must include a host".to_string())?
        .to_string();
    let port = parsed
        .port_or_known_default()
        .ok_or_else(|| "URL must include a valid port".to_string())?;

    if let Some(Host::Domain(domain)) = parsed.host() {
        if is_blocked_metadata_domain(domain) {
            return Err("Blocked cloud metadata endpoint".to_string());
        }
    }

    let dns_timeout = connect_timeout.min(timeout).max(Duration::from_secs(1));
    let resolved_addrs: Vec<SocketAddr> = match parsed.host() {
        Some(Host::Ipv4(v4)) => vec![SocketAddr::new(IpAddr::V4(v4), port)],
        Some(Host::Ipv6(v6)) => vec![SocketAddr::new(IpAddr::V6(v6), port)],
        Some(Host::Domain(domain)) => {
            tokio::time::timeout(dns_timeout, tokio::net::lookup_host((domain, port)))
                .await
                .map_err(|_| format!("DNS resolution timed out for {}", domain))?
                .map_err(|e| format!("DNS resolution failed for {}: {}", domain, e))?
                .collect()
        }
        None => return Err("URL must include a host".to_string()),
    };

    if resolved_addrs.is_empty() {
        return Err(format!("No IP addresses resolved for {}", host_str));
    }
    for addr in &resolved_addrs {
        validate_resolved_endpoint_ip(scheme, addr.ip(), port, allow_loopback_http)?;
    }

    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .timeout(timeout)
        .connect_timeout(connect_timeout)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Qollect/1.0");
    if matches!(parsed.host(), Some(Host::Domain(_))) {
        builder = builder.resolve_to_addrs(&host_str, &resolved_addrs);
    }
    builder
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {}", e))
}

/// Read an HTTP response body into a UTF-8 string with a strict byte ceiling so hostile or
/// malfunctioning endpoints cannot exhaust process memory.
pub async fn read_response_text_bounded(
    mut response: reqwest::Response,
    max_bytes: usize,
) -> Result<String, reqwest::Error> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        let remaining = max_bytes.saturating_sub(bytes.len());
        if remaining == 0 {
            break;
        }
        let take = chunk.len().min(remaining);
        bytes.extend_from_slice(&chunk[..take]);
        if bytes.len() >= max_bytes {
            break;
        }
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_unspecified_link_local_multicast_and_imds_ips() {
        assert!(is_blocked_ssrf_ip(IpAddr::V4(Ipv4Addr::UNSPECIFIED)));
        assert!(is_blocked_ssrf_ip(IpAddr::V4(Ipv4Addr::new(0, 1, 2, 3))));
        assert!(is_blocked_ssrf_ip(IpAddr::V4(Ipv4Addr::new(169, 254, 169, 254))));
        assert!(is_blocked_ssrf_ip(IpAddr::V6(Ipv6Addr::UNSPECIFIED)));
        assert!(is_blocked_ssrf_ip(IpAddr::V6("::ffff:0.0.0.0".parse().unwrap())));
        assert!(is_blocked_ssrf_ip(IpAddr::V6("::ffff:169.254.169.254".parse().unwrap())));
        assert!(is_blocked_ssrf_ip(IpAddr::V6("fe80::1".parse().unwrap())));
        assert!(is_blocked_ssrf_ip(IpAddr::V6("fd00:ec2::254".parse().unwrap())));

        assert!(!is_blocked_ssrf_ip(IpAddr::V4(Ipv4Addr::LOCALHOST)));
        assert!(!is_blocked_ssrf_ip(IpAddr::V6(Ipv6Addr::LOCALHOST)));
        assert!(!is_blocked_ssrf_ip(IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1))));
    }

    #[test]
    fn validates_resolved_ip_policies_for_loopback_http_and_mcp_ports() {
        assert!(validate_resolved_endpoint_ip("http", IpAddr::V4(Ipv4Addr::LOCALHOST), 11434, true).is_ok());
        assert!(validate_resolved_endpoint_ip("http", IpAddr::V6(Ipv6Addr::LOCALHOST), 11434, true).is_ok());
        assert!(validate_resolved_endpoint_ip("http", IpAddr::V4(Ipv4Addr::LOCALHOST), 38470, true).is_err());
        assert!(validate_resolved_endpoint_ip("https", IpAddr::V6(Ipv6Addr::LOCALHOST), 38475, true).is_err());
        assert!(validate_resolved_endpoint_ip("http", IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34)), 80, true).is_err());
        assert!(validate_resolved_endpoint_ip("https", IpAddr::V4(Ipv4Addr::UNSPECIFIED), 443, true).is_err());
        assert!(validate_resolved_endpoint_ip("https", IpAddr::V6(Ipv6Addr::UNSPECIFIED), 443, true).is_err());
    }
}
