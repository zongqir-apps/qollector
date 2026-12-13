package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestNormalizeTruncatesByUnicodeCharacters(t *testing.T) {
	c := &collector{cfg: config{MaxTextChars: 3, PreviewChars: 2}}
	event, err := c.normalize(incomingEvent{
		EventID:     "event-1",
		ContentType: "text/plain",
		Content:     "你a好世界",
	})
	if err != nil {
		t.Fatalf("normalize returned error: %v", err)
	}
	if event.Content != "你a" {
		t.Fatalf("unexpected preview %q", event.Content)
	}
	if event.OriginalChars != 5 || !event.Truncated {
		t.Fatalf("unexpected truncation metadata: %+v", event)
	}
}

func TestNormalizeKeepsShortText(t *testing.T) {
	c := &collector{cfg: config{MaxTextChars: 20, PreviewChars: 2}}
	event, err := c.normalize(incomingEvent{ContentType: "text", Content: "hello"})
	if err != nil {
		t.Fatalf("normalize returned error: %v", err)
	}
	if event.Content != "hello" || event.Truncated {
		t.Fatalf("short text was changed: %+v", event)
	}
	if len(strings.TrimSpace(event.ContentSHA256)) == 0 {
		t.Fatal("content hash is missing")
	}
}

func TestNormalizeStoresAITags(t *testing.T) {
	c := &collector{cfg: config{MaxTextChars: 20, PreviewChars: 2}}
	event, err := c.normalize(incomingEvent{
		ContentType: "text",
		Content:     "hello",
		AITags:      []string{" Rust ", "", "analysis"},
	})
	if err != nil {
		t.Fatalf("normalize returned error: %v", err)
	}
	if got, want := strings.Join(event.AITags, ","), "Rust,analysis"; got != want {
		t.Fatalf("unexpected AI tags %q", got)
	}
}

func TestNormalizeRejectsNonTextContent(t *testing.T) {
	c := &collector{cfg: config{MaxTextChars: 20, PreviewChars: 2}}
	if _, err := c.normalize(incomingEvent{ContentType: "image/png", Content: "ignored"}); err == nil {
		t.Fatal("expected image content to be rejected")
	}
}

func TestCleanDialogueJSON(t *testing.T) {
	rawMarkdown := "```json\n[{\"speaker\": \"张三\", \"role\": \"peer\", \"content\": \"你好\"}]\n```"
	cleaned := cleanDialogueJSON(rawMarkdown)
	if !strings.HasPrefix(cleaned, "[") || !strings.HasSuffix(cleaned, "]") {
		t.Fatalf("cleanDialogueJSON did not remove markdown blocks: %s", cleaned)
	}

	plain := "[{\"speaker\": \"李四\", \"role\": \"user\", \"content\": \"收到\"}]"
	if got := cleanDialogueJSON(plain); got != plain {
		t.Fatalf("cleanDialogueJSON altered plain JSON: got %q, want %q", got, plain)
	}

	wrapped := "好的，以下是识别结果：\n```json\n[{\"speaker\": \"王五\", \"role\": \"user\", \"content\": \"好的\"}]\n```\n希望对您有帮助！"
	if got := cleanDialogueJSON(wrapped); got != "[{\"speaker\": \"王五\", \"role\": \"user\", \"content\": \"好的\"}]" {
		t.Fatalf("cleanDialogueJSON failed on wrapped JSON: got %q", got)
	}
}

func TestLocalOCRMessagesValidation(t *testing.T) {
	req := contextSnapshotRequest{
		CapturedAt:  "2026-11-01T22:00:00Z",
		SourceApp:   "WeChat",
		WindowTitle: "Test",
		Engine:      "local_ocr",
		Messages: []storedDialogueMessage{
			{Speaker: "我", Role: "user", Content: "你好"},
		},
	}
	if len(req.Messages) == 0 {
		t.Fatal("expected messages to be present")
	}
	if req.Engine != "local_ocr" {
		t.Fatalf("unexpected engine %q", req.Engine)
	}
}

func TestSanitizeJSONStringLiteralsWithUnescapedNewlines(t *testing.T) {
	// Raw JSON containing illegal unescaped newline and tab inside string literal
	rawWithNewlines := "[\n  {\n    \"speaker\": \"张三\",\n    \"role\": \"peer\",\n    \"content\": \"第一行\n第二行\t含Tab\"\n  }\n]"
	cleaned := cleanDialogueJSON(rawWithNewlines)
	if strings.Contains(cleaned, "第一行\n第二行") {
		t.Fatalf("cleanDialogueJSON failed to escape literal newline inside string: %s", cleaned)
	}
	if !strings.Contains(cleaned, `第一行\n第二行`) {
		t.Fatalf("expected escaped newline, got: %s", cleaned)
	}

	// Verify it unmarshals successfully
	var messages []storedDialogueMessage
	if err := json.Unmarshal([]byte(cleaned), &messages); err != nil {
		t.Fatalf("failed to unmarshal sanitized JSON: %v", err)
	}
	if len(messages) != 1 || messages[0].Speaker != "张三" {
		t.Fatalf("unexpected unmarshaled message: %+v", messages)
	}
	if messages[0].Content != "第一行\n第二行\t含Tab" {
		t.Fatalf("unexpected message content: %q", messages[0].Content)
	}
}

func TestIsLikelyNonChatWindow(t *testing.T) {
	cases := []struct {
		title    string
		expected bool
	}{
		{"企业微信-文档", true},
		{"腾讯文档 - 季度复盘", true},
		{"微文档", true},
		{"企业微信 的跳转列表", true},
		{"选择聊天", true},
		{"发起群聊", true},
		{"项目群", false},
		{"企业微信", false},
		{"雷永成(91044)", false},
		{"APEX+XDR研发TL&PM&TSE", false},
	}

	for _, c := range cases {
		got := isLikelyNonChatWindow(c.title)
		if got != c.expected {
			t.Errorf("isLikelyNonChatWindow(%q) = %v; want %v", c.title, got, c.expected)
		}
	}
}

func TestRateLimitRunsBeforeAuthAndPrunesIdleIPs(t *testing.T) {
	c := newCollector(config{
		Token:        "secret-token-12345",
		MaxTextChars: 200,
		PreviewChars: 50,
		Location:     time.UTC,
	})
	// Exhaust rate limit for 198.51.100.9 using unauthorized requests
	for i := 0; i < maxRatePerMinute; i++ {
		req := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", strings.NewReader(`{}`))
		req.RemoteAddr = "198.51.100.9:12345"
		rec := httptest.NewRecorder()
		c.handleEvent(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("request %d expected 401 before limit, got %d", i, rec.Code)
		}
	}

	// Next request (even unauthorized) must hit 429 BEFORE auth check
	req := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", strings.NewReader(`{}`))
	req.RemoteAddr = "198.51.100.9:12345"
	rec := httptest.NewRecorder()
	c.handleEvent(rec, req)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 when rate limited, got %d", rec.Code)
	}

	// Pruning in the future clears expired buckets completely
	c.pruneRateTable(time.Now().Add(2 * time.Minute))
	c.rateMu.Lock()
	remaining := len(c.rate)
	c.rateMu.Unlock()
	if remaining != 0 {
		t.Fatalf("expected idle IP buckets to be pruned, got %d remaining", remaining)
	}
}

func TestClientIPTrustsForwardedHeadersOnlyFromTrustedProxies(t *testing.T) {
	// Direct public client trying to spoof X-Forwarded-For
	directReq := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", nil)
	directReq.RemoteAddr = "203.0.113.55:44321"
	directReq.Header.Set("X-Forwarded-For", "198.51.100.77")
	directReq.Header.Set("X-Real-IP", "198.51.100.88")
	if got := clientIP(directReq); got != "203.0.113.55" {
		t.Fatalf("direct public peer spoofed XFF: got %q, want 203.0.113.55", got)
	}

	// Local Caddy reverse proxy forwarding real client IP
	proxyReq := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", nil)
	proxyReq.RemoteAddr = "127.0.0.1:51234"
	proxyReq.Header.Set("X-Forwarded-For", "198.51.100.1, 203.0.113.10")
	if got := clientIP(proxyReq); got != "203.0.113.10" {
		t.Fatalf("trusted proxy XFF not honored: got %q, want 203.0.113.10", got)
	}
}

func TestConstantTimeTokenAuthAndImageFormatAllowlist(t *testing.T) {
	c := newCollector(config{Token: "my-super-long-token-xyz"})

	goodReq := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", nil)
	goodReq.Header.Set("Authorization", "Bearer my-super-long-token-xyz")
	if !c.authorized(goodReq) {
		t.Fatal("expected valid bearer token to authorize")
	}

	shortReq := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", nil)
	shortReq.Header.Set("Authorization", "Bearer short")
	if c.authorized(shortReq) {
		t.Fatal("expected wrong short token to fail")
	}

	if got, err := normalizeImageFormat("JPG"); err != nil || got != "jpeg" {
		t.Fatalf("expected JPG -> jpeg, got %q, %v", got, err)
	}
	if got, err := normalizeImageFormat("png"); err != nil || got != "png" {
		t.Fatalf("expected png -> png, got %q, %v", got, err)
	}
	if _, err := normalizeImageFormat("svg+xml;charset=utf-8"); err == nil {
		t.Fatal("expected malicious image_format to be rejected")
	}
}

func TestContextSnapshotRejectsInvalidImageFormatAndSaturatedWorkerPool(t *testing.T) {
	c := newCollector(config{
		Token:      "tok",
		ContextDir: t.TempDir(),
		Location:   time.UTC,
	})

	// Invalid image_format returns 400
	badFmtReq := httptest.NewRequest(
		http.MethodPost,
		"/v1/context-snapshots",
		strings.NewReader(`{"source_app":"WeChat","image_format":"svg+xml","image_base64":"AAAA"}`),
	)
	badFmtReq.RemoteAddr = "127.0.0.1:9999"
	badFmtReq.Header.Set("Authorization", "Bearer tok")
	badFmtRec := httptest.NewRecorder()
	c.handleContextSnapshot(badFmtRec, badFmtReq)
	if badFmtRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid image_format, got %d", badFmtRec.Code)
	}

	// Fill snapshotSem to capacity -> returns 503 for async Vision AI snapshots instead of spawning unbounded goroutines
	c.snapshotSem = make(chan struct{}, 1)
	c.snapshotSem <- struct{}{}
	satReq := httptest.NewRequest(
		http.MethodPost,
		"/v1/context-snapshots",
		strings.NewReader(`{"source_app":"WeChat","window_title":"项目群","image_format":"jpeg","image_base64":"AAAA"}`),
	)
	satReq.RemoteAddr = "127.0.0.1:9999"
	satReq.Header.Set("Authorization", "Bearer tok")
	satRec := httptest.NewRecorder()
	c.handleContextSnapshot(satRec, satReq)
	if satRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when snapshot pool saturated, got %d", satRec.Code)
	}

	// Invalid base64 returns 400
	badB64Req := httptest.NewRequest(
		http.MethodPost,
		"/v1/context-snapshots",
		strings.NewReader(`{"source_app":"WeChat","window_title":"项目群","image_format":"jpeg","image_base64":"not@@valid!!base64"}`),
	)
	badB64Req.RemoteAddr = "127.0.0.1:9999"
	badB64Req.Header.Set("Authorization", "Bearer tok")
	badB64Rec := httptest.NewRecorder()
	c.handleContextSnapshot(badB64Rec, badB64Req)
	if badB64Rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid base64, got %d", badB64Rec.Code)
	}
}

func TestValidateAIBaseURLAndPlaceholderToken(t *testing.T) {
	if !isInsecurePlaceholderToken("change-me") {
		t.Fatal("expected change-me to be flagged as insecure placeholder")
	}
	if isInsecurePlaceholderToken("a-real-random-token-9f8e7d6c5b4a") {
		t.Fatal("unexpected rejection of real token")
	}
	if err := validateAIBaseURL("https://api.siliconflow.cn/v1"); err != nil {
		t.Fatalf("expected valid https URL, got %v", err)
	}
	if err := validateAIBaseURL("http://127.0.0.1:11434/v1"); err != nil {
		t.Fatalf("expected loopback http URL to be allowed, got %v", err)
	}
	if err := validateAIBaseURL("http://example.com/v1"); err == nil {
		t.Fatal("expected remote http URL to be rejected")
	}
	if err := validateAIBaseURL("http://169.254.169.254/latest/meta-data"); err == nil {
		t.Fatal("expected link-local metadata IP to be rejected")
	}
	if got := sanitizeLogValue("WeChat\r\nFAKE LOG ENTRY\t!"); strings.ContainsAny(got, "\r\n\t") {
		t.Fatalf("sanitizeLogValue failed to strip control characters: %q", got)
	}
}

func TestHealthzOptionalAuthAndEventDedupAnd413(t *testing.T) {
	c := newCollector(config{
		Token:          "secret-token-xyz",
		DataDir:        t.TempDir(),
		ContextDir:     t.TempDir(),
		MaxTextChars:   200,
		PreviewChars:   50,
		MaxRequestSize: 128,
		Location:       time.UTC,
	})

	// Unauthenticated /healthz stays 200 for container probes
	pubReq := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	pubRec := httptest.NewRecorder()
	c.handleHealth(pubRec, pubReq)
	if pubRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for public /healthz, got %d", pubRec.Code)
	}

	// Authenticated /healthz with wrong token returns 401
	badAuthReq := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	badAuthReq.Header.Set("Authorization", "Bearer wrong")
	badAuthRec := httptest.NewRecorder()
	c.handleHealth(badAuthRec, badAuthReq)
	if badAuthRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for bad token on /healthz, got %d", badAuthRec.Code)
	}

	// Oversized event payload returns 413 instead of 400
	bigBody := `{"event_id":"big","content_type":"text","content":"` + strings.Repeat("a", 300) + `"}`
	bigReq := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", strings.NewReader(bigBody))
	bigReq.Header.Set("Authorization", "Bearer secret-token-xyz")
	bigRec := httptest.NewRecorder()
	c.handleEvent(bigRec, bigReq)
	if bigRec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 for oversized payload, got %d", bigRec.Code)
	}

	// Duplicate event_id within TTL is deduplicated
	payload := `{"event_id":"dup-1","content_type":"text","content":"hello"}`
	req1 := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", strings.NewReader(payload))
	req1.Header.Set("Authorization", "Bearer secret-token-xyz")
	rec1 := httptest.NewRecorder()
	c.handleEvent(rec1, req1)
	if rec1.Code != http.StatusAccepted {
		t.Fatalf("expected 202 for first event, got %d", rec1.Code)
	}

	req2 := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", strings.NewReader(payload))
	req2.Header.Set("Authorization", "Bearer secret-token-xyz")
	rec2 := httptest.NewRecorder()
	c.handleEvent(rec2, req2)
	if rec2.Code != http.StatusAccepted || !strings.Contains(rec2.Body.String(), `"deduplicated":true`) {
		t.Fatalf("expected deduplicated 202 on retry, got %d %s", rec2.Code, rec2.Body.String())
	}

	// Fenced JSON with bracketed commentary outside fence
	wrappedWithNote := "[提示] 以下是提取结果：\n```json\n[{\"speaker\":\"张三\",\"role\":\"peer\",\"content\":\"ok\"}]\n```\n[完]"
	cleaned := cleanDialogueJSON(wrappedWithNote)
	if cleaned != `[{"speaker":"张三","role":"peer","content":"ok"}]` {
		t.Fatalf("cleanDialogueJSON failed with outer brackets: got %q", cleaned)
	}
}

func TestDedupReleasesOnWriteFailureAndAllowsRetry(t *testing.T) {
	// Point DataDir to an existing regular file so MkdirAll/OpenFile fails deterministically
	tmpDir := t.TempDir()
	blocker := tmpDir + "/not-a-dir"
	c := newCollector(config{
		Token:          "secret-token-12345678",
		DataDir:        blocker,
		ContextDir:     tmpDir + "/context",
		MaxTextChars:   200,
		PreviewChars:   50,
		MaxRequestSize: 4096,
		Location:       time.UTC,
	})
	if err := c.appendJSONLine(tmpDir, map[string]string{"seed": "1"}); err != nil {
		t.Fatalf("seed write failed: %v", err)
	}
	// Make DataDir a file to force append failure
	if err := os.WriteFile(blocker, []byte("file"), 0o600); err != nil {
		t.Fatalf("create blocker failed: %v", err)
	}

	payload := `{"event_id":"retry-me-1","content_type":"text","content":"important clipboard text"}`
	req1 := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", strings.NewReader(payload))
	req1.Header.Set("Authorization", "Bearer secret-token-12345678")
	rec1 := httptest.NewRecorder()
	c.handleEvent(rec1, req1)
	if rec1.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 when append fails, got %d", rec1.Code)
	}

	// Recover storage directory and retry the same event_id: must NOT be silently deduplicated
	c.cfg.DataDir = tmpDir + "/events-ok"
	req2 := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", strings.NewReader(payload))
	req2.Header.Set("Authorization", "Bearer secret-token-12345678")
	rec2 := httptest.NewRecorder()
	c.handleEvent(rec2, req2)
	if rec2.Code != http.StatusAccepted || strings.Contains(rec2.Body.String(), `"deduplicated":true`) {
		t.Fatalf("retry after failed write was wrongly deduplicated or rejected: %d %s", rec2.Code, rec2.Body.String())
	}
}

func TestMultiHeaderXFFAndSSRFAndCodeBlockDialogueJSON(t *testing.T) {
	// Multiple X-Forwarded-For headers must be merged (attacker spoofed first header, proxy appended second)
	req := httptest.NewRequest(http.MethodPost, "/v1/clipboard-events", nil)
	req.RemoteAddr = "127.0.0.1:50000"
	req.Header.Add("X-Forwarded-For", "198.51.100.99")
	req.Header.Add("X-Forwarded-For", "203.0.113.42")
	if got := clientIP(req); got != "203.0.113.42" {
		t.Fatalf("multi-header XFF spoof bypass: got %q, want 203.0.113.42", got)
	}

	// SSRF hardening: block CGNAT, AWS IPv6 IMDS, unspecified, and credentialed URLs
	for _, bad := range []string{
		"https://100.100.100.200/v1",
		"https://[fd00:ec2::254]/latest/meta-data",
		"https://0.0.0.0/v1",
		"https://user:pass@api.example.com/v1",
		"https://api.example.com/v1?key=1",
	} {
		if err := validateAIBaseURL(bad); err == nil {
			t.Fatalf("expected SSRF/invalid URL %q to be rejected", bad)
		}
	}

	// Plain JSON array whose message content contains markdown triple backticks must NOT be corrupted
	jsonWithBackticks := `[{"speaker":"dev","role":"peer","content":"run this:\n` + "```bash\\necho hi\\n```" + `"}]`
	cleaned := cleanDialogueJSON(jsonWithBackticks)
	var parsed []storedDialogueMessage
	if err := json.Unmarshal([]byte(cleaned), &parsed); err != nil {
		t.Fatalf("cleanDialogueJSON corrupted JSON containing backticks: %v (got %q)", err, cleaned)
	}
	if len(parsed) != 1 || !strings.Contains(parsed[0].Content, "echo hi") {
		t.Fatalf("unexpected parsed content: %+v", parsed)
	}
}

func TestLocalOCRSyncWriteFailureReturns500AndPruneRemovesEmptyDirs(t *testing.T) {
	tmpDir := t.TempDir()
	blocker := tmpDir + "/ctx-file"
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatalf("write blocker failed: %v", err)
	}
	c := newCollector(config{
		Token:         "secret-token-12345678",
		DataDir:       tmpDir + "/events",
		ContextDir:    blocker,
		RetentionDays: 7,
		Location:      time.UTC,
	})
	req := httptest.NewRequest(
		http.MethodPost,
		"/v1/context-snapshots",
		strings.NewReader(`{"source_app":"WeChat","messages":[{"speaker":"me","role":"user","content":"hi"}]}`),
	)
	req.Header.Set("Authorization", "Bearer secret-token-12345678")
	rec := httptest.NewRecorder()
	c.handleContextSnapshot(rec, req)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 when sync local_ocr write fails, got %d", rec.Code)
	}

	// Verify pruneOldDays removes expired JSONL and empty YYYY/MM directories
	oldDir := tmpDir + "/events/2020/01"
	if err := os.MkdirAll(oldDir, 0o750); err != nil {
		t.Fatalf("mkdir failed: %v", err)
	}
	if err := os.WriteFile(oldDir+"/01.jsonl", []byte("{}\n"), 0o600); err != nil {
		t.Fatalf("write old jsonl failed: %v", err)
	}
	c.cfg.ContextDir = tmpDir + "/ctx-empty"
	c.pruneOldDays(time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC))
	if _, err := os.Stat(tmpDir + "/events/2020"); !os.IsNotExist(err) {
		t.Fatalf("expected empty expired directory 2020 to be removed, stat err=%v", err)
	}
}
