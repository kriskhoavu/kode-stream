package remote

import "sync"

// State is what the server knows about its remote access: where it answers, or why it closed.
type State struct {
	mu     sync.Mutex
	url    string
	closed string
}

// Snapshot is the state at one moment.
type Snapshot struct {
	// On says the remote listener answers.
	On bool `json:"on"`
	// URL is the address Tailscale serve answers on.
	URL string `json:"url,omitempty"`
	// Closed says why the remote listener closed. It stays closed until the server starts again.
	Closed string `json:"closed,omitempty"`
}

// Open records that the remote listener answers at url.
func (s *State) Open(url string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.url, s.closed = url, ""
}

// Close records that the remote listener closed.
func (s *State) Close(reason string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = reason
}

func (s *State) Snapshot() Snapshot {
	if s == nil {
		return Snapshot{}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return Snapshot{On: s.url != "" && s.closed == "", URL: s.url, Closed: s.closed}
}
