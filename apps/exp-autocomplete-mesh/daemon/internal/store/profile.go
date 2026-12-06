package store

import (
	"encoding/json"
	"fmt"
	"os"
	"os/user"
	"path/filepath"
	"sync"
	"time"

	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/core"
)

const profileFileName = "profile.json"

// ProfileStore manages a local-only, user-editable PersonalProfile JSON file
// inside dataDir with 0600 permissions and ModTime-checked hot reload.
type ProfileStore struct {
	mu      sync.Mutex
	path    string
	modTime time.Time
	cached  *core.PersonalProfile
}

// OpenProfileStore opens or creates a starter profile.json in dataDir.
func OpenProfileStore(dataDir string) (*ProfileStore, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create profile dir: %w", err)
	}
	path := filepath.Join(dataDir, profileFileName)
	ps := &ProfileStore{path: path}

	if _, err := os.Stat(path); os.IsNotExist(err) {
		starter := starterProfile()
		raw, mErr := json.MarshalIndent(starter, "", "  ")
		if mErr == nil {
			raw = append(raw, '\n')
			_ = os.WriteFile(path, raw, 0o600)
		}
	}
	_, _ = ps.reloadIfChangedLocked()
	return ps, nil
}

// Path returns the filesystem path of profile.json.
func (ps *ProfileStore) Path() string {
	return ps.path
}

// Get returns the current PersonalProfile, hot-reloading from disk if ModTime changed.
func (ps *ProfileStore) Get() *core.PersonalProfile {
	ps.mu.Lock()
	defer ps.mu.Unlock()
	p, _ := ps.reloadIfChangedLocked()
	return p
}

func (ps *ProfileStore) reloadIfChangedLocked() (*core.PersonalProfile, error) {
	info, err := os.Stat(ps.path)
	if err != nil {
		return ps.cached, err
	}
	if ps.cached != nil && !info.ModTime().After(ps.modTime) {
		return ps.cached, nil
	}
	raw, err := os.ReadFile(ps.path)
	if err != nil {
		return ps.cached, err
	}
	var parsed core.PersonalProfile
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return ps.cached, err
	}
	ps.cached = &parsed
	ps.modTime = info.ModTime()
	return ps.cached, nil
}

func starterProfile() core.PersonalProfile {
	name := ""
	if u, err := user.Current(); err == nil {
		if u.Name != "" {
			name = u.Name
		} else if u.Username != "" {
			name = u.Username
		}
	}
	return core.PersonalProfile{
		FullName:  name,
		FirstName: name,
		CustomFields: map[string]string{
			"note": "Edit this local 0600 file to customize form autofill fields",
		},
	}
}
