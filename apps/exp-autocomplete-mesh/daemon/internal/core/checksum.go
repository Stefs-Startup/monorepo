package core

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
)

// ComputeSHA256 returns the lowercase hex-encoded SHA-256 digest of data.
func ComputeSHA256(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// VerifySHA256 validates that data matches the expected hex-encoded SHA-256 digest.
func VerifySHA256(data []byte, expectedHex string) error {
	actual := ComputeSHA256(data)
	expected := strings.ToLower(strings.TrimSpace(expectedHex))
	if expected == "" {
		return fmt.Errorf("missing expected sha256 digest")
	}
	if actual != expected {
		return fmt.Errorf("sha256 mismatch: got %s, want %s", actual, expected)
	}
	return nil
}

// VerifyManifest checks both byte length and SHA-256 checksum against meta.
func VerifyManifest(meta AdapterMeta, payload []byte) error {
	if meta.SizeBytes > 0 && int64(len(payload)) != meta.SizeBytes {
		return fmt.Errorf("size mismatch: got %d bytes, want %d", len(payload), meta.SizeBytes)
	}
	return VerifySHA256(payload, meta.SHA256)
}
