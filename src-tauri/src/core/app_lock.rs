use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const FREE_FAILED_ATTEMPTS: u32 = 5;
const MAX_LOCKOUT_SECS: u64 = 30;

#[derive(Default)]
struct AttemptTracker {
    consecutive_failures: u32,
    lockout_until: Option<Instant>,
}

/// Authoritative backend application lock state.
///
/// Prevents IPC callers (or MCP/DevTools) from reading clipboard history, exporting data,
/// or reading encrypted integration secrets before unlocking with the configured password.
pub struct AppLockState {
    locked: AtomicBool,
    attempts: Mutex<AttemptTracker>,
    verify_gate: tokio::sync::Mutex<()>,
}

impl AppLockState {
    pub fn new(initially_locked: bool) -> Self {
        Self {
            locked: AtomicBool::new(initially_locked),
            attempts: Mutex::new(AttemptTracker::default()),
            verify_gate: tokio::sync::Mutex::new(()),
        }
    }

    /// Serialize password verification attempts strictly one-at-a-time to prevent
    /// concurrent TOCTOU rate-limit bypasses and Argon2id memory-exhaustion DoS.
    pub async fn lock_verify_gate(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.verify_gate.lock().await
    }

    pub fn reset_rate_limit(&self) {
        let mut tracker = self.attempts.lock();
        tracker.consecutive_failures = 0;
        tracker.lockout_until = None;
    }

    pub fn is_locked(&self) -> bool {
        self.locked.load(Ordering::SeqCst)
    }

    pub fn lock(&self) {
        self.locked.store(true, Ordering::SeqCst);
    }

    pub fn unlock(&self) {
        self.locked.store(false, Ordering::SeqCst);
        let mut tracker = self.attempts.lock();
        tracker.consecutive_failures = 0;
        tracker.lockout_until = None;
    }

    pub fn ensure_unlocked(&self) -> Result<(), String> {
        if self.is_locked() {
            return Err("APP_LOCKED: Application is locked".to_string());
        }
        Ok(())
    }

    pub fn check_rate_limit(&self) -> Result<(), String> {
        let tracker = self.attempts.lock();
        if let Some(until) = tracker.lockout_until {
            let now = Instant::now();
            if now < until {
                let remaining = until.saturating_duration_since(now).as_secs().max(1);
                return Err(format!(
                    "RATE_LIMITED: Too many failed attempts, retry in {}s",
                    remaining
                ));
            }
        }
        Ok(())
    }

    pub fn record_failure(&self) {
        let mut tracker = self.attempts.lock();
        tracker.consecutive_failures = tracker.consecutive_failures.saturating_add(1);
        if tracker.consecutive_failures >= FREE_FAILED_ATTEMPTS {
            let exponent = (tracker.consecutive_failures - FREE_FAILED_ATTEMPTS).min(4);
            let delay_secs = (2u64 << exponent).min(MAX_LOCKOUT_SECS);
            tracker.lockout_until = Some(Instant::now() + Duration::from_secs(delay_secs));
        }
    }

    pub fn record_success(&self) {
        self.unlock();
    }
}

/// Commands permitted while the application is locked behind the password gate.
///
/// Every other Tauri IPC command is rejected centrally by the invoke middleware in `main.rs`,
/// guaranteeing default-deny even as new commands are added in the future.
pub fn is_command_allowed_while_locked(command: &str) -> bool {
    matches!(
        command,
        "has_lock_password"
            | "get_lock_status"
            | "verify_lock_password"
            | "lock_app"
            | "reset_all_data"
            | "get_general_config"
            | "get_startup_metrics"
            | "was_launched_minimized"
            | "report_frontend_error"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowlist_permits_only_pre_unlock_bootstrap_commands() {
        assert!(is_command_allowed_while_locked("has_lock_password"));
        assert!(is_command_allowed_while_locked("verify_lock_password"));
        assert!(is_command_allowed_while_locked("reset_all_data"));
        assert!(is_command_allowed_while_locked("get_general_config"));

        assert!(!is_command_allowed_while_locked("get_recent_items"));
        assert!(!is_command_allowed_while_locked("export_data"));
        assert!(!is_command_allowed_while_locked("get_ai_config"));
        assert!(!is_command_allowed_while_locked("get_email_relay_config"));
        assert!(!is_command_allowed_while_locked("update_general_config"));
        assert!(!is_command_allowed_while_locked("set_lock_password"));
    }

    #[test]
    fn enforces_lock_and_unlock_transitions() {
        let state = AppLockState::new(true);
        assert!(state.is_locked());
        assert!(state.ensure_unlocked().is_err());

        state.unlock();
        assert!(!state.is_locked());
        assert!(state.ensure_unlocked().is_ok());

        state.lock();
        assert!(state.is_locked());
        assert!(state.ensure_unlocked().is_err());
    }

    #[test]
    fn applies_rate_limit_after_repeated_failures_and_clears_on_success() {
        let state = AppLockState::new(true);
        for _ in 0..(FREE_FAILED_ATTEMPTS - 1) {
            assert!(state.check_rate_limit().is_ok());
            state.record_failure();
        }
        assert!(state.check_rate_limit().is_ok());

        state.record_failure();
        let err = state.check_rate_limit().unwrap_err();
        assert!(err.starts_with("RATE_LIMITED:"));

        state.record_success();
        assert!(!state.is_locked());
        assert!(state.check_rate_limit().is_ok());
    }
}
