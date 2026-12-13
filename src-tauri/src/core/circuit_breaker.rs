use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const MAX_ERROR_PREVIEW_CHARS: usize = 200;
const HALF_OPEN_PROBE_LEASE: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CircuitBreakerSnapshot {
    pub name: String,
    pub state: String,
    pub consecutive_failures: u32,
    pub total_failures: u64,
    pub total_trips: u64,
    pub last_error: Option<String>,
    pub cooldown_remaining_secs: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BreakerPhase {
    Closed,
    Open,
    HalfOpen,
}

impl BreakerPhase {
    fn as_str(self) -> &'static str {
        match self {
            Self::Closed => "closed",
            Self::Open => "open",
            Self::HalfOpen => "half_open",
        }
    }
}

struct BreakerInner {
    phase: BreakerPhase,
    consecutive_failures: u32,
    consecutive_trips: u32,
    half_open_probe_until: Option<Instant>,
    total_failures: u64,
    total_trips: u64,
    last_error: Option<String>,
    open_until: Option<Instant>,
}

#[derive(Clone)]
struct RegistryEntry {
    snapshot: CircuitBreakerSnapshot,
    open_until: Option<Instant>,
}

static BREAKER_REGISTRY: OnceLock<Mutex<HashMap<String, RegistryEntry>>> = OnceLock::new();

fn registry() -> &'static Mutex<HashMap<String, RegistryEntry>> {
    BREAKER_REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

fn sanitize_error_preview(error: &str) -> String {
    crate::crash_log::sanitize_log_message(error, MAX_ERROR_PREVIEW_CHARS)
}

/// Reusable consecutive-failure circuit breaker with exponential backoff for background workers.
pub struct CircuitBreaker {
    name: String,
    failure_threshold: u32,
    base_cooldown_secs: u64,
    max_cooldown_secs: u64,
    inner: Mutex<BreakerInner>,
}

impl CircuitBreaker {
    pub fn new(
        name: impl Into<String>,
        failure_threshold: u32,
        base_cooldown_secs: u64,
        max_cooldown_secs: u64,
    ) -> Self {
        let name = name.into();
        let failure_threshold = failure_threshold.max(1);
        let base_cooldown_secs = base_cooldown_secs.max(1);
        let max_cooldown_secs = max_cooldown_secs.max(base_cooldown_secs);

        let breaker = Self {
            name,
            failure_threshold,
            base_cooldown_secs,
            max_cooldown_secs,
            inner: Mutex::new(BreakerInner {
                phase: BreakerPhase::Closed,
                consecutive_failures: 0,
                consecutive_trips: 0,
                half_open_probe_until: None,
                total_failures: 0,
                total_trips: 0,
                last_error: None,
                open_until: None,
            }),
        };
        breaker.publish_snapshot(Instant::now());
        breaker
    }

    pub fn allow_attempt(&self) -> bool {
        self.allow_attempt_at(Instant::now())
    }

    fn allow_attempt_at(&self, now: Instant) -> bool {
        let mut guard = self.inner.lock();
        let allowed = match guard.phase {
            BreakerPhase::Closed => true,
            BreakerPhase::HalfOpen => {
                if guard.half_open_probe_until.is_some_and(|until| now < until) {
                    false
                } else {
                    guard.half_open_probe_until = Some(now + HALF_OPEN_PROBE_LEASE);
                    true
                }
            }
            BreakerPhase::Open => {
                if guard.open_until.map(|until| now >= until).unwrap_or(true) {
                    guard.phase = BreakerPhase::HalfOpen;
                    guard.open_until = None;
                    guard.half_open_probe_until = Some(now + HALF_OPEN_PROBE_LEASE);
                    true
                } else {
                    false
                }
            }
        };
        let entry = RegistryEntry {
            snapshot: self.build_snapshot(&guard, now),
            open_until: guard.open_until,
        };
        drop(guard);
        registry().lock().insert(self.name.clone(), entry);
        allowed
    }

    /// Release an acquired half-open probe slot without recording success or failure
    /// (for example when a caller aborts early due to an unavailable lock or empty input).
    pub fn cancel_probe(&self) {
        let mut guard = self.inner.lock();
        if guard.phase == BreakerPhase::HalfOpen {
            guard.half_open_probe_until = None;
        }
    }

    pub fn record_success(&self) {
        self.record_success_at(Instant::now());
    }

    fn record_success_at(&self, now: Instant) {
        let mut guard = self.inner.lock();
        let was_tripped = guard.phase != BreakerPhase::Closed || guard.consecutive_failures > 0;
        guard.phase = BreakerPhase::Closed;
        guard.consecutive_failures = 0;
        guard.consecutive_trips = 0;
        guard.half_open_probe_until = None;
        guard.open_until = None;
        if was_tripped {
            guard.last_error = None;
        }
        let entry = RegistryEntry {
            snapshot: self.build_snapshot(&guard, now),
            open_until: guard.open_until,
        };
        drop(guard);
        registry().lock().insert(self.name.clone(), entry);
        if was_tripped {
            crate::crash_log::log_runtime(
                "INFO",
                &self.name,
                "circuit breaker recovered to closed state",
            );
        }
    }

    /// Record a failure. Returns `true` when this failure transitions the breaker into `open`.
    pub fn record_failure(&self, error: &str) -> bool {
        self.record_failure_at(error, Instant::now())
    }

    fn record_failure_at(&self, error: &str, now: Instant) -> bool {
        let mut guard = self.inner.lock();
        guard.consecutive_failures = guard.consecutive_failures.saturating_add(1);
        guard.total_failures = guard.total_failures.saturating_add(1);
        let preview = sanitize_error_preview(error);
        guard.last_error = Some(preview.clone());

        let newly_tripped = match guard.phase {
            BreakerPhase::Open => false,
            BreakerPhase::HalfOpen => {
                guard.half_open_probe_until = None;
                true
            }
            BreakerPhase::Closed => guard.consecutive_failures >= self.failure_threshold,
        };

        let mut cooldown_secs = 0u64;
        if newly_tripped {
            guard.phase = BreakerPhase::Open;
            guard.half_open_probe_until = None;
            guard.consecutive_trips = guard.consecutive_trips.saturating_add(1);
            guard.total_trips = guard.total_trips.saturating_add(1);
            let exp = (guard.consecutive_trips.saturating_sub(1)).min(10);
            let multiplier = 1u64.checked_shl(exp).unwrap_or(u64::MAX);
            cooldown_secs = self
                .base_cooldown_secs
                .saturating_mul(multiplier)
                .min(self.max_cooldown_secs);
            guard.open_until = Some(now + Duration::from_secs(cooldown_secs));
        }

        let consecutive = guard.consecutive_failures;
        let trips = guard.total_trips;
        let entry = RegistryEntry {
            snapshot: self.build_snapshot(&guard, now),
            open_until: guard.open_until,
        };
        drop(guard);
        registry().lock().insert(self.name.clone(), entry);

        if newly_tripped {
            crate::crash_log::log_runtime(
                "WARN",
                &self.name,
                &format!(
                    "circuit breaker tripped (consecutive={}, trips={}, cooldown={}s): {}",
                    consecutive, trips, cooldown_secs, preview
                ),
            );
        }

        newly_tripped
    }

    pub fn reset(&self) {
        let now = Instant::now();
        let mut guard = self.inner.lock();
        guard.phase = BreakerPhase::Closed;
        guard.consecutive_failures = 0;
        guard.consecutive_trips = 0;
        guard.half_open_probe_until = None;
        guard.open_until = None;
        guard.last_error = None;
        let entry = RegistryEntry {
            snapshot: self.build_snapshot(&guard, now),
            open_until: guard.open_until,
        };
        drop(guard);
        registry().lock().insert(self.name.clone(), entry);
    }

    pub fn snapshot(&self) -> CircuitBreakerSnapshot {
        let now = Instant::now();
        let guard = self.inner.lock();
        self.build_snapshot(&guard, now)
    }

    fn publish_snapshot(&self, now: Instant) {
        let entry = {
            let guard = self.inner.lock();
            RegistryEntry {
                snapshot: self.build_snapshot(&guard, now),
                open_until: guard.open_until,
            }
        };
        registry().lock().insert(self.name.clone(), entry);
    }

    fn build_snapshot(&self, guard: &BreakerInner, now: Instant) -> CircuitBreakerSnapshot {
        let (effective_phase, cooldown_remaining_secs) = match (guard.phase, guard.open_until) {
            (BreakerPhase::Open, Some(until)) if until > now => (
                BreakerPhase::Open,
                until.saturating_duration_since(now).as_secs().max(1),
            ),
            (BreakerPhase::Open, _) => (BreakerPhase::HalfOpen, 0),
            (phase, _) => (phase, 0),
        };
        CircuitBreakerSnapshot {
            name: self.name.clone(),
            state: effective_phase.as_str().to_string(),
            consecutive_failures: guard.consecutive_failures,
            total_failures: guard.total_failures,
            total_trips: guard.total_trips,
            last_error: guard.last_error.clone(),
            cooldown_remaining_secs,
        }
    }
}

pub fn all_snapshots() -> Vec<CircuitBreakerSnapshot> {
    all_snapshots_at(Instant::now())
}

fn all_snapshots_at(now: Instant) -> Vec<CircuitBreakerSnapshot> {
    let mut items: Vec<CircuitBreakerSnapshot> = registry()
        .lock()
        .values()
        .map(|entry| {
            let mut snap = entry.snapshot.clone();
            if snap.state == "open" {
                match entry.open_until {
                    Some(until) if until > now => {
                        snap.cooldown_remaining_secs =
                            until.saturating_duration_since(now).as_secs().max(1);
                    }
                    _ => {
                        snap.state = "half_open".to_string();
                        snap.cooldown_remaining_secs = 0;
                    }
                }
            }
            snap
        })
        .collect();
    items.sort_by(|a, b| a.name.cmp(&b.name));
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trips_after_threshold_and_applies_exponential_backoff() {
        let t0 = Instant::now();
        let cb = CircuitBreaker::new("test_backoff", 3, 10, 35);

        assert!(cb.allow_attempt_at(t0));
        assert!(!cb.record_failure_at("err 1", t0));
        assert!(!cb.record_failure_at("err 2", t0));
        assert!(cb.record_failure_at("err 3", t0));

        // Open during 10s cooldown
        assert!(!cb.allow_attempt_at(t0 + Duration::from_secs(5)));
        // Transitions to half_open at t0 + 10s
        assert!(cb.allow_attempt_at(t0 + Duration::from_secs(10)));
        assert_eq!(cb.snapshot().state, "half_open");

        // Failure in half_open immediately re-opens with 20s cooldown
        assert!(cb.record_failure_at("err 4", t0 + Duration::from_secs(10)));
        assert!(!cb.allow_attempt_at(t0 + Duration::from_secs(25)));
        assert!(cb.allow_attempt_at(t0 + Duration::from_secs(30)));

        // Third trip is clamped to max_cooldown_secs = 35
        assert!(cb.record_failure_at("err 5", t0 + Duration::from_secs(30)));
        assert!(!cb.allow_attempt_at(t0 + Duration::from_secs(64)));
        assert!(cb.allow_attempt_at(t0 + Duration::from_secs(65)));

        // Success closes the breaker
        cb.record_success_at(t0 + Duration::from_secs(66));
        let snap = cb.snapshot();
        assert_eq!(snap.state, "closed");
        assert_eq!(snap.consecutive_failures, 0);
        assert_eq!(snap.total_trips, 3);
        assert_eq!(snap.last_error, None);
    }

    #[test]
    fn sanitizes_utf8_and_multiline_errors_without_panicking() {
        let long_cn = format!("第一行错误\n第二行{}", "中文错误消息".repeat(50));
        let preview = sanitize_error_preview(&long_cn);
        assert!(!preview.contains('\n'));
        assert!(preview.ends_with("..."));
        assert!(preview.chars().count() <= MAX_ERROR_PREVIEW_CHARS + 3);
    }

    #[test]
    fn all_snapshots_transitions_expired_open_breaker_to_half_open() {
        let t0 = Instant::now();
        let name = format!("test_live_expiry_{}", std::process::id());
        let cb = CircuitBreaker::new(name.clone(), 1, 5, 30);
        assert!(cb.record_failure_at("network down", t0));

        let during = all_snapshots_at(t0 + Duration::from_secs(2))
            .into_iter()
            .find(|s| s.name == name)
            .expect("breaker snapshot present");
        assert_eq!(during.state, "open");
        assert!(during.cooldown_remaining_secs >= 1);

        let after = all_snapshots_at(t0 + Duration::from_secs(6))
            .into_iter()
            .find(|s| s.name == name)
            .expect("breaker snapshot present after expiry");
        assert_eq!(after.state, "half_open");
        assert_eq!(after.cooldown_remaining_secs, 0);
    }
}
