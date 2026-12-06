package store

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWALAppendRedactsPIIAndCheckpointsCursor(t *testing.T) {
	dir := t.TempDir()
	wal, err := OpenWALStore(dir)
	if err != nil {
		t.Fatalf("open wal: %v", err)
	}
	defer wal.Close()

	d1, err := wal.Append(
		"evt-1",
		"Authorization: Bearer super_secret_jwt_12345 user@example.com",
		"sk-proj-abcdef1234567890",
		"com.apple.dt.Xcode",
		1700000000000,
	)
	if err != nil {
		t.Fatalf("append d1: %v", err)
	}
	if d1.Seq != 1 {
		t.Fatalf("expected seq 1, got %d", d1.Seq)
	}
	if strings.Contains(d1.PrefixContext, "super_secret_jwt_12345") || strings.Contains(d1.PrefixContext, "user@example.com") {
		t.Fatalf("PII leaked in prefix_context: %q", d1.PrefixContext)
	}
	if strings.Contains(d1.AcceptedCompletion, "abcdef1234567890") {
		t.Fatalf("PII leaked in accepted_completion: %q", d1.AcceptedCompletion)
	}

	raw, err := os.ReadFile(filepath.Join(dir, walFileName))
	if err != nil {
		t.Fatalf("read wal file: %v", err)
	}
	if strings.Contains(string(raw), "super_secret_jwt_12345") || strings.Contains(string(raw), "user@example.com") {
		t.Fatalf("PII persisted to disk: %s", string(raw))
	}

	if err := wal.SaveCursor(1); err != nil {
		t.Fatalf("save cursor: %v", err)
	}
	if wal.Cursor() != 1 {
		t.Fatalf("expected cursor 1, got %d", wal.Cursor())
	}

	deltas, hi, err := wal.ReadSince(0, 10)
	if err != nil {
		t.Fatalf("read since: %v", err)
	}
	if len(deltas) != 1 || hi != 1 {
		t.Fatalf("expected 1 delta with hi=1, got len=%d hi=%d", len(deltas), hi)
	}
}

func TestWALDirtyStateRecoveryOnCorruptedTrailingLine(t *testing.T) {
	dir := t.TempDir()
	wal, err := OpenWALStore(dir)
	if err != nil {
		t.Fatalf("open wal: %v", err)
	}
	if _, err := wal.Append("evt-1", "func main()", " {}", "com.apple.Terminal", 1000); err != nil {
		t.Fatalf("append: %v", err)
	}
	_ = wal.Close()

	// Simulate crash mid-write by appending a corrupted partial JSON line
	walPath := filepath.Join(dir, walFileName)
	f, err := os.OpenFile(walPath, os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		t.Fatalf("open raw wal: %v", err)
	}
	_, _ = f.WriteString(`{"seq":2,"id":"evt-2","prefix_context":"corrupted_partial`)
	_ = f.Close()

	// Re-open should recover cleanly by truncating the corrupted trailing line
	recovered, err := OpenWALStore(dir)
	if err != nil {
		t.Fatalf("re-open wal after crash: %v", err)
	}
	defer recovered.Close()

	if recovered.EntryCount() != 1 {
		t.Fatalf("expected 1 valid entry after recovery, got %d", recovered.EntryCount())
	}

	// Next append should get seq 2 and succeed
	d2, err := recovered.Append("evt-2", "if err != nil", " { return err }", "com.apple.Terminal", 2000)
	if err != nil {
		t.Fatalf("append after recovery: %v", err)
	}
	if d2.Seq != 2 {
		t.Fatalf("expected seq 2 after recovery, got %d", d2.Seq)
	}
}
