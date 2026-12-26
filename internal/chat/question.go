package chat

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"time"
)

// questionTimeout denies a question that nobody answers.
const questionTimeout = 30 * time.Minute

// Decision is the person's answer to a question.
type Decision string

const (
	DecisionAllow Decision = "allow"
	// DecisionAllowChat allows this call and the later ones of its kind, for the rest of the chat.
	DecisionAllowChat Decision = "allow_chat"
	DecisionDeny      Decision = "deny"
)

// What the agent reads as the result of a call that was denied.
const (
	deniedByPerson = "The person said no. Do not try the same thing in another way. Say what you wanted to do, or ask how to go on."
	deniedByTime   = "Nobody answered this question in %d minutes, so it counts as a no. Go on without it, and say so in your answer."
	deniedByPlan   = "This chat is at the level Plan, so it changes nothing and runs nothing. Stay in plan mode. Only the person can raise the level."
	planReceived   = "The person has your plan and did not approve it yet. Stay in plan mode and change nothing. End your answer now, without the plan's text: the person reads it, answers, or raises the level of this chat."
	planInAnswer   = "The person reads your plan in the text of your answer, and did not approve it yet. This call showed them none. If your answer does not hold the whole plan, write it there now. Then end your answer. Stay in plan mode and change nothing."
	deniedByRead   = "This chat only reads."
)

// ErrQuestionClosed refuses an answer to a question that is not open: it was answered, it ran out of time or its turn
// ended.
var ErrQuestionClosed = errors.New("this question is no longer open")

// Question is a tool call that waits for the person.
type Question struct {
	// ID is the engine's name of the question.
	ID   string `json:"id"`
	Tool string `json:"tool"`
	// Text describes the call as EventTool does, and Input is the call as the engine made it.
	Text      string          `json:"text"`
	Files     []string        `json:"files,omitempty"`
	Input     json.RawMessage `json:"input"`
	ToolUseID string          `json:"toolUseId,omitempty"`
	// AllowChat says that the person may answer with DecisionAllowChat.
	AllowChat bool `json:"allowChat"`
	// ExpiresAt is when the question is denied without an answer.
	ExpiresAt time.Time `json:"expiresAt"`

	// Allowance is the tool that DecisionAllowChat keeps for the chat, or empty when the question does not offer it.
	Allowance string `json:"-"`
	// Plan is set when the agent asks to leave the plan mode and to carry out its plan. It is empty when the call holds no
	// plan.
	Plan *string `json:"-"`
}

// Answer is what the engine does with a question.
type Answer struct {
	Allow bool
	// ForChat allows the later calls of the same kind in this turn too.
	ForChat bool
	// Message tells the agent why the call is denied.
	Message string
}

// QuestionAnswer is how a question was closed.
type QuestionAnswer struct {
	QuestionID string   `json:"questionId"`
	Decision   Decision `json:"decision"`
	// TimedOut says that nobody answered in time.
	TimedOut bool `json:"timedOut,omitempty"`
}

type openQuestion struct {
	Question
	// answer takes one answer and never blocks.
	answer chan Answer
}

// asker gives a turn the way to ask. A turn that cannot change anything gets a no for every question, and the person
// never sees one.
func (s *Service) asker(owner, id string, level Level, turn *liveTurn) func(Question) func(context.Context) Answer {
	return func(question Question) func(context.Context) Answer {
		if !level.changes() {
			message := deniedByRead
			if level == LevelPlan {
				message = deniedByPlan
			}
			if question.Plan != nil {
				message = planInAnswer
				if *question.Plan != "" {
					message = planReceived
				}
			}
			return func(context.Context) Answer { return Answer{Message: message} }
		}
		question.AllowChat = question.Allowance != ""
		question.ExpiresAt = s.now().Add(s.questionTimeout).UTC()
		open := &openQuestion{Question: question, answer: make(chan Answer, 1)}
		turn.ask(open)
		s.tell(turn, owner, id, Event{Type: EventQuestion, Question: &open.Question})
		expired := time.NewTimer(s.questionTimeout)
		return func(ctx context.Context) Answer {
			defer expired.Stop()
			select {
			case answer := <-open.answer:
				return answer
			case <-expired.C:
				// An answer that came at the same moment closed the question, and counts.
				_ = s.settle(turn, owner, id, question.ID, QuestionAnswer{Decision: DecisionDeny, TimedOut: true})
				return <-open.answer
			case <-ctx.Done():
				turn.close(open)
				return Answer{Message: context.Cause(ctx).Error()}
			}
		}
	}
}

// AnswerQuestion gives the person's answer to an open question of the running turn.
func (s *Service) AnswerQuestion(ctx context.Context, owner, id, questionID string, decision Decision) (Chat, error) {
	if decision != DecisionAllow && decision != DecisionAllowChat && decision != DecisionDeny {
		return Chat{}, InvalidError{"decision must be allow, allow_chat or deny"}
	}
	if _, err := s.repository.Get(ctx, owner, id); err != nil {
		return Chat{}, err
	}
	s.mu.Lock()
	turn := s.turns[id]
	s.mu.Unlock()
	if turn == nil || turn.ctx.Err() != nil {
		return Chat{}, ErrQuestionClosed
	}
	if err := s.settle(turn, owner, id, questionID, QuestionAnswer{Decision: decision}); err != nil {
		return Chat{}, err
	}
	return s.Get(ctx, owner, id)
}

// settle closes a question with its one answer.
func (s *Service) settle(turn *liveTurn, owner, id, questionID string, given QuestionAnswer) error {
	turn.settling.Lock()
	defer turn.settling.Unlock()
	open := turn.question(questionID)
	if open == nil {
		return ErrQuestionClosed
	}
	answer := Answer{Allow: given.Decision != DecisionDeny, ForChat: given.Decision == DecisionAllowChat}
	switch {
	case answer.ForChat && open.Allowance == "":
		return InvalidError{"this call can be allowed only once"}
	case answer.ForChat:
		ctx, cancel := context.WithTimeout(context.Background(), saveTimeout)
		defer cancel()
		if err := s.repository.AllowTool(ctx, owner, id, open.Allowance); err != nil {
			return err
		}
	case given.TimedOut:
		answer.Message = fmt.Sprintf(deniedByTime, int(s.questionTimeout.Minutes()))
	case !answer.Allow:
		answer.Message = deniedByPerson
	}
	if !turn.close(open) {
		return ErrQuestionClosed
	}
	given.QuestionID = questionID
	s.tell(turn, owner, id, Event{Type: EventAnswered, Answer: &given})
	open.answer <- answer
	return nil
}

// tell appends an event that changes the chat, with the chat as it is after it.
func (s *Service) tell(turn *liveTurn, owner, id string, event Event) {
	ctx, cancel := context.WithTimeout(context.Background(), saveTimeout)
	defer cancel()
	if chat, err := s.Get(ctx, owner, id); err != nil {
		log.Printf("chat %s: reading the chat for a question: %v", id, err)
	} else {
		event.Chat = &chat
	}
	turn.append(event)
}

// withQuestion shows a chat whose turn waits for the person.
func (s *Service) withQuestion(chat Chat) Chat {
	s.mu.Lock()
	turn := s.turns[chat.ID]
	s.mu.Unlock()
	if turn == nil || chat.State != StateAnswering {
		return chat
	}
	if open := turn.question(""); open != nil {
		question := open.Question
		chat.State, chat.Question = StateAsking, &question
	}
	return chat
}

// ask opens a question. The turn's clock stands still until none is open.
func (t *liveTurn) ask(question *openQuestion) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.questions = append(t.questions, question)
	t.clock.pause()
}

// close takes a question away, and says whether it was open.
func (t *liveTurn) close(question *openQuestion) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	for i, open := range t.questions {
		if open == question {
			t.questions = append(t.questions[:i:i], t.questions[i+1:]...)
			if len(t.questions) == 0 {
				t.clock.resume()
			}
			return true
		}
	}
	return false
}

// question finds an open question, or the oldest one without an id.
func (t *liveTurn) question(id string) *openQuestion {
	t.mu.Lock()
	defer t.mu.Unlock()
	for _, open := range t.questions {
		if id == "" || open.ID == id {
			return open
		}
	}
	return nil
}

func (t *liveTurn) asks() bool { return t.question("") != nil }

func (t *liveTurn) startClock(limit time.Duration, expire func()) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.clock = workClock{left: limit, expire: expire}
	t.clock.resume()
}

func (t *liveTurn) stopClock() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.clock.pause()
}

// workClock measures the time a turn works, without the time it waits for the person. liveTurn.mu guards it.
type workClock struct {
	left   time.Duration
	since  time.Time
	expire func()
	// timer is nil while the clock stands still.
	timer *time.Timer
}

func (c *workClock) resume() {
	if c.timer == nil && c.expire != nil {
		c.since, c.timer = time.Now(), time.AfterFunc(c.left, c.expire)
	}
}

func (c *workClock) pause() {
	if c.timer != nil {
		c.timer.Stop()
		c.left -= time.Since(c.since)
		c.timer = nil
	}
}
