use std::collections::HashMap;
use std::time::Instant;

pub const MAX_CHUNK_TOTAL: usize = 256;
pub const MAX_ACTIVE_CHUNK_SESSIONS: usize = 16;
pub const MAX_CHUNK_SESSION_BYTES: usize = 32 * 1024 * 1024;
pub const CHUNK_IDLE_TIMEOUT_SECS: u64 = 12;
const MAX_SESSION_ID_LEN: usize = 64;

#[derive(Clone, serde::Serialize)]
pub struct ChunkProgressPayload {
    pub session_id: String,
    pub index: usize,
    pub total: usize,
}

#[derive(Clone, serde::Serialize)]
pub struct ChunkCompletePayload {
    pub total: usize,
    pub char_count: usize,
}

#[derive(Clone, serde::Serialize)]
pub struct ChunkTimeoutPayload {
    pub session_id: String,
    pub received: usize,
    pub total: usize,
}

pub struct ChunkSession {
    pub total: usize,
    pub chunks: HashMap<usize, String>,
    pub total_bytes: usize,
    pub last_updated: Instant,
}

pub fn parse_qollect_chunk_frame(text: &str) -> Option<(String, usize, usize, String)> {
    let trimmed = text.trim();
    if !trimmed.starts_with("---QOLLECT-CHUNK:v1:") || !trimmed.ends_with("---QOLLECT-CHUNK-END---") {
        return None;
    }
    let first_line_end = trimmed.find('\n')?;
    let header = trimmed[..first_line_end].trim();
    let end_marker_start = trimmed.rfind("---QOLLECT-CHUNK-END---")?;

    let header_prefix = "---QOLLECT-CHUNK:v1:";
    let header_suffix = "---";
    if !header.starts_with(header_prefix) || !header.ends_with(header_suffix) {
        return None;
    }
    let meta_str = &header[header_prefix.len()..header.len() - header_suffix.len()];
    let parts: Vec<&str> = meta_str.split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let session_id = parts[0].trim().to_string();
    if session_id.is_empty() || session_id.len() > MAX_SESSION_ID_LEN {
        return None;
    }
    let index: usize = parts[1].parse().ok()?;
    let total: usize = parts[2].parse().ok()?;
    if index < 1 || index > total || total < 2 || total > MAX_CHUNK_TOTAL {
        return None;
    }

    // `first_line_end` already points at the header's `\n` (including `\r\n`), so
    // `first_line_end + 1` starts directly on the first payload byte; strip only the
    // trailing separator newline right before `---QOLLECT-CHUNK-END---`.
    let raw_payload = &trimmed[first_line_end + 1..end_marker_start];
    let payload = raw_payload
        .strip_suffix("\r\n")
        .unwrap_or_else(|| raw_payload.strip_suffix('\n').unwrap_or(raw_payload));

    Some((session_id, index, total, payload.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_chunk_frames_with_lf_and_crlf() {
        let lf = "---QOLLECT-CHUNK:v1:sess42:1:3---\n你好，世界\nline2\n---QOLLECT-CHUNK-END---";
        let (sid, idx, total, payload) = parse_qollect_chunk_frame(lf).expect("valid LF frame");
        assert_eq!(sid, "sess42");
        assert_eq!(idx, 1);
        assert_eq!(total, 3);
        assert_eq!(payload, "你好，世界\nline2");

        let crlf = "---QOLLECT-CHUNK:v1:abc:2:2---\r\nbody\r\n---QOLLECT-CHUNK-END---";
        let (sid2, idx2, total2, payload2) =
            parse_qollect_chunk_frame(crlf).expect("valid CRLF frame");
        assert_eq!(sid2, "abc");
        assert_eq!(idx2, 2);
        assert_eq!(total2, 2);
        assert_eq!(payload2, "body");
    }

    #[test]
    fn rejects_invalid_or_out_of_bounds_chunk_frames() {
        assert!(parse_qollect_chunk_frame("plain text").is_none());
        // total < 2
        assert!(parse_qollect_chunk_frame(
            "---QOLLECT-CHUNK:v1:s1:1:1---\nbody\n---QOLLECT-CHUNK-END---"
        )
        .is_none());
        // total > MAX_CHUNK_TOTAL
        assert!(parse_qollect_chunk_frame(
            "---QOLLECT-CHUNK:v1:s1:1:999---\nbody\n---QOLLECT-CHUNK-END---"
        )
        .is_none());
        // empty session id
        assert!(parse_qollect_chunk_frame(
            "---QOLLECT-CHUNK:v1::1:2---\nbody\n---QOLLECT-CHUNK-END---"
        )
        .is_none());
        // index > total
        assert!(parse_qollect_chunk_frame(
            "---QOLLECT-CHUNK:v1:s1:4:3---\nbody\n---QOLLECT-CHUNK-END---"
        )
        .is_none());
        // index == 0
        assert!(parse_qollect_chunk_frame(
            "---QOLLECT-CHUNK:v1:s1:0:3---\nbody\n---QOLLECT-CHUNK-END---"
        )
        .is_none());
    }

    #[test]
    fn preserves_leading_blank_line_in_chunk_payload() {
        let frame = "---QOLLECT-CHUNK:v1:sess42:1:2---\n\nsecond line\n---QOLLECT-CHUNK-END---";
        let parsed = parse_qollect_chunk_frame(frame).expect("valid chunk frame");
        assert_eq!(parsed.3, "\nsecond line");
    }
}
