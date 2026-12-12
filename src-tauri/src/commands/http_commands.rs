use crate::commands::mcp_commands::McpState;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use std::str::FromStr;
use std::time::{Duration, Instant};
use tauri::State;
use url::Host;

const MAX_RESPONSE_BYTES: usize = 5 * 1024 * 1024; // 5 MB limit
const DEFAULT_TIMEOUT_MS: u64 = 30_000;
const MAX_REDIRECTS: usize = 5;

#[derive(Debug, Deserialize)]
pub struct HttpRequestOptions {
    pub method: String,
    pub url: String,
    pub headers: Option<Vec<(String, String)>>,
    pub body: Option<String>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct HttpResponsePayload {
    pub status: u16,
    pub status_text: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub elapsed_ms: u64,
    pub size_bytes: usize,
    pub is_json: bool,
}

fn is_cloud_metadata_target(parsed: &url::Url) -> bool {
    match parsed.host() {
        Some(Host::Ipv4(v4)) => v4.is_link_local(),
        Some(Host::Ipv6(v6)) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return v4.is_link_local();
            }
            // AWS IPv6 IMDS (fd00:ec2::254) and IPv6 link-local (fe80::/10)
            let segs = v6.segments();
            (segs[0] == 0xfd00 && segs[1] == 0x0ec2) || (segs[0] & 0xffc0) == 0xfe80
        }
        Some(Host::Domain(domain)) => {
            let host = domain.trim_end_matches('.').to_ascii_lowercase();
            host == "metadata.google.internal"
                || host == "metadata.goog"
                || host == "metadata.azure.internal"
                || host == "metadata"
                || host == "instance-data"
        }
        None => true,
    }
}

fn is_loopback_host(parsed: &url::Url) -> bool {
    match parsed.host() {
        Some(Host::Ipv4(v4)) => v4.is_loopback() || v4.is_unspecified(),
        Some(Host::Ipv6(v6)) => {
            if v6.is_loopback() || v6.is_unspecified() {
                return true;
            }
            if let Some(v4) = v6.to_ipv4_mapped() {
                return v4.is_loopback() || v4.is_unspecified();
            }
            false
        }
        Some(Host::Domain(domain)) => {
            let host = domain.trim_end_matches('.').to_ascii_lowercase();
            host == "localhost" || host.ends_with(".localhost")
        }
        None => false,
    }
}

pub fn validate_http_request_target(
    parsed: &url::Url,
    blocked_loopback_ports: &[u16],
) -> Result<(), String> {
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("URL must start with http:// or https://".to_string());
    }
    if is_cloud_metadata_target(parsed) {
        return Err("Blocked request to cloud metadata / link-local endpoint".to_string());
    }
    if is_loopback_host(parsed) {
        if let Some(port) = parsed.port_or_known_default() {
            if blocked_loopback_ports.contains(&port) {
                return Err(format!(
                    "Blocked request to internal Qollect MCP loopback port {}",
                    port
                ));
            }
        }
    }
    Ok(())
}

async fn send_http_request_with_policy(
    request: HttpRequestOptions,
    blocked_loopback_ports: Vec<u16>,
) -> Result<HttpResponsePayload, String> {
    let raw_url = request.url.trim();
    if raw_url.is_empty() {
        return Err("URL cannot be empty".to_string());
    }

    if !raw_url.starts_with("http://") && !raw_url.starts_with("https://") {
        return Err("URL must start with http:// or https://".to_string());
    }

    let parsed_url =
        url::Url::parse(raw_url).map_err(|e| format!("Invalid URL: {}", e))?;
    validate_http_request_target(&parsed_url, &blocked_loopback_ports)?;

    let normalized_method = request.method.trim().to_uppercase();
    let method = match normalized_method.as_str() {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "PUT" => Method::PUT,
        "PATCH" => Method::PATCH,
        "DELETE" => Method::DELETE,
        "HEAD" => Method::HEAD,
        "OPTIONS" => Method::OPTIONS,
        _ => return Err(format!("Invalid HTTP method: {}", request.method)),
    };

    let timeout = Duration::from_millis(
        request
            .timeout_ms
            .unwrap_or(DEFAULT_TIMEOUT_MS)
            .clamp(100, 120_000),
    );

    let redirect_policy = reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            return attempt.stop();
        }
        if let Err(msg) = validate_http_request_target(attempt.url(), &blocked_loopback_ports) {
            return attempt.error(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                msg,
            ));
        }
        attempt.follow()
    });

    let client = reqwest::Client::builder()
        .timeout(timeout)
        .connect_timeout(Duration::from_secs(10))
        .user_agent("Qollect/1.0")
        .redirect(redirect_policy)
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

    let mut req_builder = client.request(method.clone(), parsed_url).timeout(timeout);

    let mut header_map = HeaderMap::new();
    if let Some(headers) = request.headers {
        for (k, v) in headers {
            let trimmed_k = k.trim();
            if trimmed_k.is_empty() {
                continue;
            }
            if let (Ok(name), Ok(val)) = (
                HeaderName::from_str(trimmed_k),
                HeaderValue::from_str(&v),
            ) {
                header_map.insert(name, val);
            }
        }
    }
    req_builder = req_builder.headers(header_map);

    if let Some(body_text) = request.body {
        if !body_text.is_empty() && method != Method::GET && method != Method::HEAD {
            req_builder = req_builder.body(body_text);
        }
    }

    let start_time = Instant::now();
    let mut response = req_builder
        .send()
        .await
        .map_err(|e| format!("Request failed: {}", e))?;

    let elapsed_ms = start_time.elapsed().as_millis() as u64;

    let status = response.status();
    let status_code = status.as_u16();
    let status_text = status.canonical_reason().unwrap_or("").to_string();

    let mut resp_headers = Vec::new();
    for (name, value) in response.headers() {
        if let Ok(v_str) = value.to_str() {
            resp_headers.push((name.as_str().to_string(), v_str.to_string()));
        }
    }

    let mut bytes = Vec::new();
    let mut size_bytes = 0usize;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("Failed to read response body: {}", e))?
    {
        size_bytes = size_bytes.saturating_add(chunk.len());
        let remaining = MAX_RESPONSE_BYTES.saturating_sub(bytes.len());
        if remaining > 0 {
            let take = chunk.len().min(remaining);
            bytes.extend_from_slice(&chunk[..take]);
        }
        if bytes.len() >= MAX_RESPONSE_BYTES {
            break;
        }
    }

    let body_str = String::from_utf8_lossy(&bytes).to_string();
    let is_json = serde_json::from_str::<serde_json::Value>(&body_str).is_ok();

    Ok(HttpResponsePayload {
        status: status_code,
        status_text,
        headers: resp_headers,
        body: body_str,
        elapsed_ms,
        size_bytes,
        is_json,
    })
}

#[tauri::command]
pub async fn send_http_request(
    request: HttpRequestOptions,
    mcp_state: State<'_, McpState>,
) -> Result<HttpResponsePayload, String> {
    let mut blocked_ports = Vec::new();
    {
        let cfg = mcp_state.config.lock().await;
        if let Some(p) = cfg.port {
            blocked_ports.push(p);
        }
    }
    if let Some(server) = &mcp_state.server {
        if let Some(active_port) = server.get_current_port().await {
            if !blocked_ports.contains(&active_port) {
                blocked_ports.push(active_port);
            }
        }
    }
    if blocked_ports.is_empty() {
        blocked_ports.push(38470);
    }

    send_http_request_with_policy(request, blocked_ports).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_empty_url_rejected() {
        let req = HttpRequestOptions {
            method: "GET".to_string(),
            url: "".to_string(),
            headers: None,
            body: None,
            timeout_ms: None,
        };
        let res = send_http_request_with_policy(req, vec![38470]).await;
        assert!(res.is_err());
        assert_eq!(res.unwrap_err(), "URL cannot be empty");
    }

    #[tokio::test]
    async fn test_invalid_scheme_rejected() {
        let req = HttpRequestOptions {
            method: "GET".to_string(),
            url: "ftp://example.com".to_string(),
            headers: None,
            body: None,
            timeout_ms: None,
        };
        let res = send_http_request_with_policy(req, vec![38470]).await;
        assert!(res.is_err());
        assert_eq!(res.unwrap_err(), "URL must start with http:// or https://");
    }

    #[tokio::test]
    async fn test_invalid_method_rejected() {
        let req = HttpRequestOptions {
            method: "INVALID_METHOD".to_string(),
            url: "https://example.com".to_string(),
            headers: None,
            body: None,
            timeout_ms: None,
        };
        let res = send_http_request_with_policy(req, vec![38470]).await;
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("Invalid HTTP method"));
    }

    #[test]
    fn blocks_cloud_metadata_and_own_mcp_loopback_port() {
        let blocked = [38470u16];
        assert!(validate_http_request_target(
            &url::Url::parse("http://169.254.169.254/latest/meta-data/").unwrap(),
            &blocked
        )
        .is_err());
        assert!(validate_http_request_target(
            &url::Url::parse("http://[::ffff:169.254.169.254]/").unwrap(),
            &blocked
        )
        .is_err());
        assert!(validate_http_request_target(
            &url::Url::parse("http://[fd00:ec2::254]/latest/meta-data/").unwrap(),
            &blocked
        )
        .is_err());
        assert!(validate_http_request_target(
            &url::Url::parse("http://metadata.google.internal/computeMetadata/v1/").unwrap(),
            &blocked
        )
        .is_err());
        assert!(validate_http_request_target(
            &url::Url::parse("http://127.0.0.1:38470/mcp").unwrap(),
            &blocked
        )
        .is_err());
        assert!(validate_http_request_target(
            &url::Url::parse("http://localhost:38470/mcp").unwrap(),
            &blocked
        )
        .is_err());
        assert!(validate_http_request_target(
            &url::Url::parse("http://[::1]:38470/mcp").unwrap(),
            &blocked
        )
        .is_err());
        assert!(validate_http_request_target(
            &url::Url::parse("http://[::ffff:127.0.0.1]:38470/mcp").unwrap(),
            &blocked
        )
        .is_err());
        // Legitimate developer local API on another port remains allowed for CurlBox
        assert!(validate_http_request_target(
            &url::Url::parse("http://localhost:3000/api/health").unwrap(),
            &blocked
        )
        .is_ok());
    }
}

