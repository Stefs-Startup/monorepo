package store

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/core"
)

const (
	walFileName    = "deltas.wal.jsonl"
	cursorFileName = "deltas.cursor"
)

// WALStore is an offline-first append-only JSONL telemetry store with fsync,
// atomic cursor checkpointing, and trailing-line crash recovery.
type WALStore struct {
	mu         sync.Mutex
	dir        string
	walPath    string
	cursorPath string
	file       *os.File
	nextSeq    int64
	count      int64
	cursor     int64
}

// OpenWALStore opens or creates the WAL in dataDir and recovers from any
// corrupted trailing line left by an unclean shutdown.
func OpenWALStore(dataDir string) (*WALStore, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}

	walPath := filepath.Join(dataDir, walFileName)
	cursorPath := filepath.Join(dataDir, cursorFileName)

	f, err := os.OpenFile(walPath, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, fmt.Errorf("open wal: %w", err)
	}

	validOffset, lastSeq, count, err := scanAndRecoverWAL(f)
	if err != nil {
		_ = f.Close()
		return nil, err
	}

	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, fmt.Errorf("stat wal: %w", err)
	}
	if validOffset < info.Size() {
		if err := f.Truncate(validOffset); err != nil {
			_ = f.Close()
			return nil, fmt.Errorf("truncate corrupted wal tail: %w", err)
		}
		if err := f.Sync(); err != nil {
			_ = f.Close()
			return nil, fmt.Errorf("sync recovered wal: %w", err)
		}
	}

	if _, err := f.Seek(validOffset, io.SeekStart); err != nil {
		_ = f.Close()
		return nil, fmt.Errorf("seek wal end: %w", err)
	}

	cursor := readCursorFile(cursorPath)

	return &WALStore{
		dir:        dataDir,
		walPath:    walPath,
		cursorPath: cursorPath,
		file:       f,
		nextSeq:    lastSeq + 1,
		count:      count,
		cursor:     cursor,
	}, nil
}

// scanAndRecoverWAL reads all complete, valid JSONL lines from f and returns
// the byte offset of the last valid line, the highest seq seen, and valid line count.
func scanAndRecoverWAL(f *os.File) (validOffset int64, lastSeq int64, count int64, err error) {
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return 0, 0, 0, fmt.Errorf("seek wal start: %w", err)
	}
	reader := bufio.NewReader(f)
	var offset int64

	for {
		line, readErr := reader.ReadBytes('\n')
		if len(line) > 0 {
			trimmed := bytes.TrimSpace(line)
			if len(trimmed) > 0 {
				var d core.TelemetryDelta
				if jsonErr := json.Unmarshal(trimmed, &d); jsonErr != nil {
					// Corrupted or partial trailing line: stop here so caller truncates.
					break
				}
				if d.Seq > lastSeq {
					lastSeq = d.Seq
				}
				count++
			}
			// Only advance validOffset if line ended cleanly with '\n' or was valid JSON at EOF.
			offset += int64(len(line))
			validOffset = offset
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return validOffset, lastSeq, count, fmt.Errorf("scan wal: %w", readErr)
		}
	}
	return validOffset, lastSeq, count, nil
}

func readCursorFile(path string) int64 {
	b, err := os.ReadFile(path)
	if err != nil {
		return 0
	}
	v, err := strconv.ParseInt(strings.TrimSpace(string(b)), 10, 64)
	if err != nil || v < 0 {
		return 0
	}
	return v
}

// Append redacts PII from prefixContext and acceptedCompletion, appends an "accept"
// delta to deltas.wal.jsonl, and fsyncs the file.
func (w *WALStore) Append(id, prefixContext, acceptedCompletion, appBundleID string, timestampMs int64) (core.TelemetryDelta, error) {
	return w.AppendFeedback(id, "accept", prefixContext, acceptedCompletion, "", "", appBundleID, timestampMs)
}

// AppendFeedback redacts PII from all text fields (prefix, accepted, rejected), appends a
// feedback delta ("accept", "reject", or "observe") to deltas.wal.jsonl, and fsyncs the file.
func (w *WALStore) AppendFeedback(
	id, eventType, prefixContext, acceptedCompletion, rejectedCompletion, rejectReason, appBundleID string,
	timestampMs int64,
) (core.TelemetryDelta, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.file == nil {
		return core.TelemetryDelta{}, fmt.Errorf("wal store is closed")
	}
	if timestampMs <= 0 {
		timestampMs = time.Now().UnixMilli()
	}

	delta := core.TelemetryDelta{
		Seq:                w.nextSeq,
		ID:                 id,
		EventType:          eventType,
		PrefixContext:      core.RedactPII(prefixContext),
		AcceptedCompletion: core.RedactPII(acceptedCompletion),
		RejectedCompletion: core.RedactPII(rejectedCompletion),
		RejectReason:       rejectReason,
		AppBundleID:        appBundleID,
		TimestampMs:        timestampMs,
	}

	line, err := json.Marshal(delta)
	if err != nil {
		return core.TelemetryDelta{}, fmt.Errorf("marshal delta: %w", err)
	}
	line = append(line, '\n')

	if _, err := w.file.Write(line); err != nil {
		return core.TelemetryDelta{}, fmt.Errorf("write wal: %w", err)
	}
	if err := w.file.Sync(); err != nil {
		return core.TelemetryDelta{}, fmt.Errorf("fsync wal: %w", err)
	}

	w.nextSeq++
	w.count++
	return delta, nil
}

// AppendRedactedDelta appends an already-constructed delta (enforcing RedactPII).
func (w *WALStore) AppendRedactedDelta(d core.TelemetryDelta) (core.TelemetryDelta, error) {
	return w.AppendFeedback(
		d.ID,
		d.EventType,
		d.PrefixContext,
		d.AcceptedCompletion,
		d.RejectedCompletion,
		d.RejectReason,
		d.AppBundleID,
		d.TimestampMs,
	)
}

// ReadSince returns deltas with Seq > sinceSeq up to limit (default 500),
// along with the highest Seq returned (or sinceSeq if empty).
func (w *WALStore) ReadSince(sinceSeq int64, limit int) ([]core.TelemetryDelta, int64, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if limit <= 0 {
		limit = 500
	}

	f, err := os.Open(w.walPath)
	if err != nil {
		return nil, sinceSeq, fmt.Errorf("open wal for read: %w", err)
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)

	var out []core.TelemetryDelta
	highest := sinceSeq

	for scanner.Scan() {
		trimmed := bytes.TrimSpace(scanner.Bytes())
		if len(trimmed) == 0 {
			continue
		}
		var d core.TelemetryDelta
		if err := json.Unmarshal(trimmed, &d); err != nil {
			continue
		}
		if d.Seq > sinceSeq {
			out = append(out, d)
			if d.Seq > highest {
				highest = d.Seq
			}
			if len(out) >= limit {
				break
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, sinceSeq, fmt.Errorf("scan wal: %w", err)
	}
	return out, highest, nil
}

// SaveCursor atomically persists the sync cursor using write-temp + fsync + rename.
func (w *WALStore) SaveCursor(cursor int64) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	tmpPath := w.cursorPath + ".tmp"
	f, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return fmt.Errorf("create temp cursor: %w", err)
	}
	if _, err := f.WriteString(strconv.FormatInt(cursor, 10) + "\n"); err != nil {
		_ = f.Close()
		return fmt.Errorf("write temp cursor: %w", err)
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return fmt.Errorf("sync temp cursor: %w", err)
	}
	if err := f.Close(); err != nil {
		return fmt.Errorf("close temp cursor: %w", err)
	}
	if err := os.Rename(tmpPath, w.cursorPath); err != nil {
		return fmt.Errorf("rename cursor: %w", err)
	}
	w.cursor = cursor
	return nil
}

// Cursor returns the last persisted sync cursor.
func (w *WALStore) Cursor() int64 {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.cursor
}

// EntryCount returns the total number of valid entries in the WAL.
func (w *WALStore) EntryCount() int64 {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.count
}

// Close closes the underlying WAL file handle.
func (w *WALStore) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return nil
	}
	err := w.file.Close()
	w.file = nil
	return err
}
