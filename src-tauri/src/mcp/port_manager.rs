use std::net::TcpListener;

/// Safe non-destructive local port helper.
///
/// Never spawns `netstat`/`lsof`/`taskkill`/`kill` or terminates running processes
/// (eliminating self-termination bugs and blocking Tokio worker stalls). When a port
/// is busy, callers advance to the next port via `checked_add(1)` and bind atomically.
pub struct PortManager {
    _app_name: String,
}

impl PortManager {
    pub fn new(app_name: &str) -> Self {
        Self {
            _app_name: app_name.to_string(),
        }
    }

    pub fn is_loopback_port_available(&self, port: u16) -> bool {
        TcpListener::bind(("127.0.0.1", port)).is_ok()
    }
}
