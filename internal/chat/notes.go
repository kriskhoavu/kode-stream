package chat

import (
	"context"
	"fmt"
	"math"
	"strings"
	"unicode/utf8"
)

const (
	// MaxNotes bounds the notes of one chat.
	MaxNotes = 50
	// MaxNoteBytes bounds the text of one note. The browser lets a person type 4,000 characters, each at most 4 bytes.
	MaxNoteBytes = 16 << 10
	// A note's place and size are in the board's own units. The board ends where a note can no longer be found.
	maxNotePlace = 10000
	minNoteSize  = 80
	maxNoteSize  = 2000
)

// NoteColors are the papers a note can have. The first is the one a new note gets.
var NoteColors = []string{"yellow", "blue", "green", "pink"}

// A Note is text that a person keeps beside a chat. The agent of the chat never reads it.
type Note struct {
	ID     string  `json:"id"`
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Width  float64 `json:"width"`
	Height float64 `json:"height"`
	Color  string  `json:"color"`
	Text   string  `json:"text"`
}

// Notes lists the chat's notes, the lowest on the board first.
func (s *Service) Notes(ctx context.Context, owner, id string) ([]Note, error) {
	if _, err := s.repository.Get(ctx, owner, id); err != nil {
		return nil, err
	}
	notes, err := s.repository.Notes(ctx, id)
	if notes == nil {
		notes = []Note{}
	}
	return notes, err
}

// SetNotes replaces the chat's notes with the ones given, in their order. A person edits their notes in one browser at
// a time, so the last board that was saved is the chat's board.
func (s *Service) SetNotes(ctx context.Context, owner, id string, notes []Note) ([]Note, error) {
	if _, err := s.repository.Get(ctx, owner, id); err != nil {
		return nil, err
	}
	if len(notes) > MaxNotes {
		return nil, InvalidError{Message: fmt.Sprintf("a chat holds at most %d notes", MaxNotes)}
	}
	kept := make([]Note, 0, len(notes))
	seen := map[string]bool{}
	for _, note := range notes {
		note.ID = strings.TrimSpace(note.ID)
		if note.ID == "" || len(note.ID) > 64 || seen[note.ID] {
			return nil, InvalidError{Message: "every note needs an id of its own, of at most 64 characters"}
		}
		seen[note.ID] = true
		if len(note.Text) > MaxNoteBytes || !utf8.ValidString(note.Text) {
			return nil, InvalidError{Message: fmt.Sprintf("a note holds at most %d bytes of text", MaxNoteBytes)}
		}
		if !knownNoteColor(note.Color) {
			return nil, InvalidError{Message: "a note's color is one of " + strings.Join(NoteColors, ", ")}
		}
		for _, value := range []float64{note.X, note.Y, note.Width, note.Height} {
			if math.IsNaN(value) || math.IsInf(value, 0) {
				return nil, InvalidError{Message: "a note's place and size are numbers"}
			}
		}
		note.X, note.Y = within(note.X, 0, maxNotePlace), within(note.Y, 0, maxNotePlace)
		note.Width, note.Height = within(note.Width, minNoteSize, maxNoteSize), within(note.Height, minNoteSize, maxNoteSize)
		kept = append(kept, note)
	}
	if err := s.repository.SetNotes(ctx, id, kept); err != nil {
		return nil, err
	}
	return kept, nil
}

func knownNoteColor(color string) bool {
	for _, known := range NoteColors {
		if color == known {
			return true
		}
	}
	return false
}

func within(value, low, high float64) float64 {
	return math.Round(math.Min(math.Max(value, low), high))
}
