package chat_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"kode-stream/internal/chat"
)

func TestAChatKeepsItsNotesInTheirOrderUntilItIsDeleted(t *testing.T) {
	f := newFixture(t)
	id, other := f.create(), f.create()
	ctx := context.Background()
	if notes, err := f.service.Notes(ctx, owner, id); err != nil || notes == nil || len(notes) != 0 {
		t.Fatalf("a new chat: notes = %#v, err = %v", notes, err)
	}
	board := []chat.Note{
		{ID: "b", X: 330.4, Y: 14, Width: 200, Height: 112, Color: "blue", Text: "Check the trim."},
		{ID: "a", X: -5, Y: 20000, Width: 10, Height: 9000, Color: "yellow", Text: ""},
	}
	saved, err := f.service.SetNotes(ctx, owner, id, board)
	if err != nil {
		t.Fatal(err)
	}
	// A place or a size outside the board comes back inside it.
	want := []chat.Note{
		{ID: "b", X: 330, Y: 14, Width: 200, Height: 112, Color: "blue", Text: "Check the trim."},
		{ID: "a", X: 0, Y: 10000, Width: 80, Height: 2000, Color: "yellow", Text: ""},
	}
	read, err := f.service.Notes(ctx, owner, id)
	if err != nil {
		t.Fatal(err)
	}
	for name, got := range map[string][]chat.Note{"saved": saved, "read": read} {
		if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
			t.Errorf("%s = %+v, want %+v", name, got, want)
		}
	}
	if notes, err := f.service.Notes(ctx, owner, other); err != nil || len(notes) != 0 {
		t.Fatalf("another chat: notes = %+v, err = %v", notes, err)
	}
	if _, err := f.service.SetNotes(ctx, owner, id, want[:1]); err != nil {
		t.Fatal(err)
	}
	if notes, _ := f.service.Notes(ctx, owner, id); len(notes) != 1 || notes[0].ID != "b" {
		t.Fatalf("after a second save: notes = %+v", notes)
	}
	if err := f.service.Delete(ctx, owner, id); err != nil {
		t.Fatal(err)
	}
	if notes, err := f.repository.Notes(ctx, id); err != nil || len(notes) != 0 {
		t.Fatalf("after the chat was deleted: notes = %+v, err = %v", notes, err)
	}
}

func TestABoardThatBreaksALimitIsRefusedWhole(t *testing.T) {
	f := newFixture(t)
	id := f.create()
	ctx := context.Background()
	good := chat.Note{ID: "n", Width: 200, Height: 120, Color: "yellow", Text: "Kept"}
	if _, err := f.service.SetNotes(ctx, owner, id, []chat.Note{good}); err != nil {
		t.Fatal(err)
	}
	many := make([]chat.Note, chat.MaxNotes+1)
	for i := range many {
		many[i] = chat.Note{ID: strings.Repeat("x", i+1), Width: 200, Height: 120, Color: "yellow"}
	}
	with := func(change func(*chat.Note)) []chat.Note {
		note := good
		change(&note)
		return []chat.Note{note}
	}
	for name, board := range map[string][]chat.Note{
		"too many notes": many[:chat.MaxNotes+1],
		"no id":          with(func(n *chat.Note) { n.ID = " " }),
		"one id twice":   {good, good},
		"too much text":  with(func(n *chat.Note) { n.Text = strings.Repeat("a", chat.MaxNoteBytes+1) }),
		"unknown color":  with(func(n *chat.Note) { n.Color = "red" }),
	} {
		var invalid chat.InvalidError
		if _, err := f.service.SetNotes(ctx, owner, id, board); !errors.As(err, &invalid) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
	if notes, _ := f.service.Notes(ctx, owner, id); len(notes) != 1 || notes[0] != good {
		t.Fatalf("the board after refused saves = %+v", notes)
	}
}
