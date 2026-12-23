package chat

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"kode-stream/internal/harness/domain"
)

const (
	// PageLimit is the number of entries one page of a chat holds at most.
	PageLimit = 50
	// turnTimeout ends a turn that never ends by itself.
	turnTimeout = 30 * time.Minute
	// transcriptRefresh is how often the transcripts get a new date.
	transcriptRefresh = 24 * time.Hour
	saveTimeout       = 10 * time.Second
)

type Dependencies struct {
	Repository  Repository
	Engine      Engine
	Transcripts Transcripts
	Workspaces  Workspaces
	Library     Library
	// ClaudeSessions is nil on a server that people sign in to. Such a server lists none.
	ClaudeSessions ClaudeSessions
	// Tasks is nil on a server whose harness is off. Its chats get no task tools.
	Tasks Tasks
	// ToolsURL is where a turn's process calls the chat tools, on loopback. Empty gives a turn no chat tools.
	ToolsURL string
	// Settings reads the AI settings for each turn.
	Settings func() (EngineSettings, error)
	// Root holds one directory per chat.
	Root string
	Now  func() time.Time
}

type Service struct {
	repository  Repository
	engine      Engine
	transcripts Transcripts
	workspaces  Workspaces
	library     Library
	claude      ClaudeSessions
	tasks       Tasks
	toolsURL    string
	settings    func() (EngineSettings, error)
	root        string
	now         func() time.Time

	// linking orders a change of a link and the start of a turn.
	linking sync.Mutex

	mu sync.Mutex
	// turns holds the running turn of each chat. A chat that is being deleted holds an entry too.
	turns map[string]*liveTurn
	// started closes, and is replaced, each time a turn enters turns.
	started chan struct{}
	closing bool
	stop    context.CancelFunc
}

func New(deps Dependencies) *Service {
	now := deps.Now
	if now == nil {
		now = time.Now
	}
	return &Service{repository: deps.Repository, engine: deps.Engine, transcripts: deps.Transcripts, workspaces: deps.Workspaces, library: deps.Library, claude: deps.ClaudeSessions, tasks: deps.Tasks, toolsURL: deps.ToolsURL, settings: deps.Settings, root: deps.Root, now: now, turns: map[string]*liveTurn{}, started: make(chan struct{}), stop: func() {}}
}

// Start marks the turns that the last stop of the server cut, and keeps the transcripts from the engine's clean-up.
func (s *Service) Start(ctx context.Context) error {
	if _, err := s.repository.Interrupt(ctx); err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	s.mu.Lock()
	s.stop = cancel
	s.mu.Unlock()
	s.refreshTranscripts(ctx)
	go func() {
		ticker := time.NewTicker(transcriptRefresh)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.refreshTranscripts(ctx)
			}
		}
	}()
	return nil
}

// refreshTranscripts gives each transcript today's date. Every Claude Code process of the person removes a transcript
// that did not change for 30 days, in every project, so an idle chat would lose its text.
func (s *Service) refreshTranscripts(ctx context.Context) {
	paths, err := s.repository.TranscriptPaths(ctx)
	if err != nil {
		log.Printf("chat: listing the transcripts: %v", err)
		return
	}
	for _, path := range paths {
		if err := os.Chtimes(path, time.Time{}, s.now()); err != nil && !errors.Is(err, os.ErrNotExist) {
			log.Printf("chat: refreshing the date of a transcript: %v", err)
		}
	}
}

// Close cuts every running turn and waits for their processes, up to wait. The chats become interrupted.
func (s *Service) Close(wait time.Duration) {
	s.mu.Lock()
	s.closing = true
	s.stop()
	turns := make([]*liveTurn, 0, len(s.turns))
	for _, turn := range s.turns {
		turns = append(turns, turn)
	}
	s.mu.Unlock()
	for _, turn := range turns {
		turn.cancel(errClosing)
	}
	deadline := time.After(wait)
	for _, turn := range turns {
		select {
		case <-turn.free:
		case <-deadline:
			return
		}
	}
}

func (s *Service) Create(ctx context.Context, owner string) (Chat, error) {
	chat := s.newChat(owner)
	return chat, s.repository.Create(ctx, chat)
}

func (s *Service) newChat(owner string) Chat {
	now := s.now().UTC()
	return Chat{ID: uuid.NewString(), Owner: owner, Engine: s.engine.ID(), State: StateIdle, CreatedAt: now, UpdatedAt: now}
}

func (s *Service) List(ctx context.Context, owner string) ([]Chat, error) {
	chats, err := s.repository.List(ctx, owner)
	if err != nil {
		return nil, err
	}
	known, err := s.knownWorkspaces(ctx)
	if err != nil {
		return nil, err
	}
	for i := range chats {
		chats[i] = withLink(withTranscript(chats[i]), known)
	}
	return chats, s.withTasks(ctx, owner, chats)
}

func (s *Service) Get(ctx context.Context, owner, id string) (Chat, error) {
	chat, err := s.repository.Get(ctx, owner, id)
	if err != nil {
		return Chat{}, err
	}
	if chat.Workspace != nil {
		known, err := s.knownWorkspaces(ctx)
		if err != nil {
			return Chat{}, err
		}
		chat = withLink(chat, known)
	}
	chats := []Chat{withTranscript(chat)}
	err = s.withTasks(ctx, owner, chats)
	return chats[0], err
}

func withTranscript(chat Chat) Chat {
	chat.TranscriptMissing = chat.Turns > 0 && chat.State != StateAnswering && !exists(chat.TranscriptPath)
	return chat
}

// Turns reads a chat's text, the last entries first or the ones before a cursor. The entries of a running turn are
// left out: the stream carries that turn from its start.
func (s *Service) Turns(ctx context.Context, owner, id string, before, limit int) (Page, error) {
	empty := Page{Turns: []domain.TranscriptTurn{}}
	s.mu.Lock()
	turn := s.turns[id]
	s.mu.Unlock()
	chat, err := s.repository.Get(ctx, owner, id)
	if err != nil {
		return empty, err
	}
	if chat.TranscriptPath == "" {
		return empty, nil
	}
	if turn != nil {
		if earlier, begun := turn.earlierEntries(); begun {
			if earlier == 0 {
				return empty, nil
			}
			if before <= 0 || before > earlier {
				before = earlier
			}
		}
	}
	if limit <= 0 || limit > PageLimit {
		limit = PageLimit
	}
	return s.transcripts.Page(chat.TranscriptPath, before, limit)
}

// Delete ends the running turn, then removes the chat's text, its directory and its rows. The rows go last, so a
// delete that fails can be repeated.
func (s *Service) Delete(ctx context.Context, owner, id string) error {
	if _, err := s.repository.Get(ctx, owner, id); err != nil {
		return err
	}
	hold, err := s.holdForDelete(ctx, id)
	if err != nil {
		return err
	}
	defer s.release(id, hold)
	chat, err := s.repository.Get(ctx, owner, id)
	if err != nil {
		return err
	}
	if err := removeTranscript(chat); err != nil {
		return fmt.Errorf("the chat's transcript was not removed: %w", err)
	}
	if err := os.RemoveAll(s.directory(id)); err != nil {
		return fmt.Errorf("the chat's directory was not removed: %w", err)
	}
	return s.repository.Delete(ctx, owner, id)
}

// holdForDelete stops the chat's turn and takes its place, so no message starts another one.
func (s *Service) holdForDelete(ctx context.Context, id string) (*liveTurn, error) {
	for {
		s.mu.Lock()
		turn := s.turns[id]
		if turn == nil {
			hold := newLiveTurn(s.now)
			s.turns[id] = hold
			s.mu.Unlock()
			return hold, nil
		}
		s.mu.Unlock()
		turn.cancel(errStopped)
		select {
		case <-turn.free:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

// The engine names a transcript's folder after the directory of the conversation. That directory is the chat's own, so
// the folder holds this chat only: its transcripts and what the engine files beside them.
func removeTranscript(chat Chat) error {
	if chat.TranscriptPath == "" {
		return nil
	}
	if folder := filepath.Dir(chat.TranscriptPath); strings.HasSuffix(filepath.Base(folder), chat.ID) {
		return os.RemoveAll(folder)
	}
	if err := os.Remove(chat.TranscriptPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

func (s *Service) directory(id string) string { return filepath.Join(s.root, id) }

func exists(path string) bool {
	if path == "" {
		return false
	}
	_, err := os.Stat(path)
	return err == nil
}
