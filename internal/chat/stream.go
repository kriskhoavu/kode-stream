package chat

import (
	"context"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"kode-stream/internal/harness/domain"
)

type EventType string

const (
	// EventChat holds the chat as it is when a stream opens. It is always the first event.
	EventChat EventType = "chat"
	// EventStarted opens a turn and holds its message.
	EventStarted EventType = "started"
	// EventText holds the next part of the answer.
	EventText EventType = "text"
	// EventTool is one call of a tool, with the files it names.
	EventTool EventType = "tool"
	// EventQuestion asks the person whether a tool may run. The turn waits for the answer.
	EventQuestion EventType = "question"
	// EventAnswered closes a question.
	EventAnswered EventType = "answered"
	// EventLink is a change of the chat's link while the turn runs.
	EventLink EventType = "link"
	// EventTask is a request that the agent created in this turn.
	EventTask EventType = "task"
	// EventEnded closes a turn and holds the chat, and the turn's usage.
	EventEnded EventType = "ended"
)

// Event is one step of a running turn. Events live in memory until the turn ends.
type Event struct {
	// ID is <turn>:<number>. A stream that opens again continues after it.
	ID      string    `json:"-"`
	Type    EventType `json:"type"`
	Message string    `json:"message,omitempty"`
	Text    string    `json:"text,omitempty"`
	Tool    string    `json:"tool,omitempty"`
	Files   []string  `json:"files,omitempty"`
	// ToolUseID names the call of an EventTool. A question names its call with the same id.
	ToolUseID string `json:"toolUseId,omitempty"`
	// Question is what an EventQuestion asks.
	Question *Question `json:"question,omitempty"`
	// Answer closes the question that it names.
	Answer *QuestionAnswer `json:"answer,omitempty"`
	At     *time.Time      `json:"at,omitempty"`
	Usage  *domain.Usage   `json:"usage,omitempty"`
	// Stopped says that the person ended the turn before its answer was complete.
	Stopped bool   `json:"stopped,omitempty"`
	Error   string `json:"error,omitempty"`
	Chat    *Chat  `json:"chat,omitempty"`
	// Link is the change that an EventLink tells of.
	Link *TimelineEvent `json:"link,omitempty"`
	// Task is the request that an EventTask tells of.
	Task *TimelineEvent `json:"task,omitempty"`
}

// liveTurn is a running turn: its process's context and its events, which every open stream reads.
type liveTurn struct {
	id     string
	ctx    context.Context
	cancel context.CancelCauseFunc
	now    func() time.Time
	// token names this turn to the chat tools. A turn that only holds a chat's place has none.
	token         string
	owner, chatID string
	// linkRead says that the turn has read the chat's link. Service.linking guards it.
	linkRead bool
	// free closes when the chat can take a message again.
	free chan struct{}

	mu     sync.Mutex
	events []Event
	// changed closes, and is replaced, on each new event.
	changed chan struct{}
	over    bool
	begun   bool
	// earlier counts the entries before this turn, which the transcript at history holds.
	earlier int
	history string
	// questions wait for the person, the oldest first.
	questions []*openQuestion
	clock     workClock

	// settling orders the answers to a question: one of them closes it.
	settling sync.Mutex
	// movedFrom is the chat as it was, when this turn forks its conversation into another directory.
	movedFrom *Chat
}

func newLiveTurn(now func() time.Time) *liveTurn {
	ctx, cancel := context.WithCancelCause(context.Background())
	return &liveTurn{id: uuid.NewString()[:8], ctx: ctx, cancel: cancel, now: now, free: make(chan struct{}), changed: make(chan struct{})}
}

func (t *liveTurn) begin(earlier int, history string, first Event) {
	t.mu.Lock()
	t.begun, t.earlier, t.history = true, earlier, history
	t.mu.Unlock()
	t.append(first)
}

// startOver is a turn whose conversation was not found: its new transcript holds nothing older.
func (t *liveTurn) startOver() {
	t.mu.Lock()
	t.earlier = 0
	t.mu.Unlock()
}

// readHistory changes the transcript that holds the earlier entries.
func (t *liveTurn) readHistory(path string) {
	t.mu.Lock()
	t.history = path
	t.mu.Unlock()
}

// earlierEntries says how many entries came before this turn, and which transcript holds them.
func (t *liveTurn) earlierEntries() (int, string, bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.earlier, t.history, t.begun
}

func (t *liveTurn) append(event Event) {
	t.mu.Lock()
	defer t.mu.Unlock()
	event.ID = t.id + ":" + strconv.Itoa(len(t.events)+1)
	if event.At == nil {
		at := t.now().UTC()
		event.At = &at
	}
	t.events = append(t.events, event)
	close(t.changed)
	t.changed = make(chan struct{})
}

func (t *liveTurn) end(last ...Event) {
	for _, event := range last {
		t.append(event)
	}
	t.mu.Lock()
	t.over = true
	close(t.changed)
	t.changed = make(chan struct{})
	t.mu.Unlock()
	t.cancel(nil)
	close(t.free)
}

func (t *liveTurn) since(read int) ([]Event, <-chan struct{}, bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	return append([]Event{}, t.events[read:]...), t.changed, t.over
}

// Stream follows one chat over its turns. One goroutine reads it.
type Stream struct {
	service *Service
	chatID  string
	first   *Chat
	turn    *liveTurn
	read    int
	started <-chan struct{}
}

// Stream opens a chat's events. after is the id of the last event the page has, so a running turn continues there. Any
// other running turn is sent from its start.
func (s *Service) Stream(ctx context.Context, owner, id, after string) (*Stream, error) {
	stream := &Stream{service: s, chatID: id}
	// The turn comes before the record: a turn that ends in between still sends its last event.
	stream.join()
	if stream.turn != nil {
		if turnID, number, ok := strings.Cut(after, ":"); ok && turnID == stream.turn.id {
			if read, err := strconv.Atoi(number); err == nil && read > 0 {
				events, _, _ := stream.turn.since(0)
				stream.read = min(read, len(events))
			}
		}
	}
	chat, err := s.Get(ctx, owner, id)
	if err != nil {
		return nil, err
	}
	stream.first = &chat
	return stream, nil
}

func (st *Stream) join() {
	st.service.mu.Lock()
	defer st.service.mu.Unlock()
	st.started = st.service.started
	if turn := st.service.turns[st.chatID]; turn != nil {
		st.turn, st.read = turn, 0
	}
}

// Next waits for the next events. It returns ctx's error when none came in time, and the stream stays usable.
func (st *Stream) Next(ctx context.Context) ([]Event, error) {
	if st.first != nil {
		event := Event{Type: EventChat, Chat: st.first}
		st.first = nil
		return []Event{event}, nil
	}
	for {
		if st.turn == nil {
			if st.join(); st.turn == nil {
				select {
				case <-st.started:
					continue
				case <-ctx.Done():
					return nil, ctx.Err()
				}
			}
		}
		events, changed, over := st.turn.since(st.read)
		if len(events) > 0 {
			st.read += len(events)
			return joinText(events), nil
		}
		if over {
			// Service.release takes a turn away before it ends it, so join never finds this one again.
			st.turn = nil
			continue
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

// joinText makes one event of the parts of a text that wait together, so a page that joins late gets few events.
func joinText(events []Event) []Event {
	joined := events[:0]
	var text strings.Builder
	flush := func() {
		if text.Len() > 0 {
			joined[len(joined)-1].Text = text.String()
			text.Reset()
		}
	}
	for _, event := range events {
		if event.Type == EventText && text.Len() > 0 {
			text.WriteString(event.Text)
			joined[len(joined)-1].ID = event.ID
			continue
		}
		flush()
		joined = append(joined, event)
		if event.Type == EventText {
			text.WriteString(event.Text)
		}
	}
	flush()
	return joined
}
