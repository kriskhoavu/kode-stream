package ai

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAChatRunsOnTheClaudeProvidersCommandAndProfile(t *testing.T) {
	service, _, _, _, _, _ := launchTestService(t, true)
	service.ConfigureProfiles(madeUpProfiles(t))
	executable := filepath.Join(t.TempDir(), "claude")
	if err := os.WriteFile(executable, []byte("#!/bin/sh\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	settings, err := service.Settings()
	if err != nil || settings.Chat != (ChatSettings{TurnsTogether: 3}) {
		t.Fatalf("defaults = %+v, err = %v", settings.Chat, err)
	}
	settings.Providers["claude"] = LaunchTemplate{Enabled: true, Executable: executable, Profile: "claude-api"}
	settings.Chat = ChatSettings{Model: " haiku ", TurnsTogether: 5}
	if _, err := service.Save(settings); err != nil {
		t.Fatal(err)
	}
	engine, err := service.ChatEngine()
	if err != nil || engine.Executable != executable || engine.Env["ANTHROPIC_API_KEY"] != "made-up-claude" || engine.Model != "haiku" || engine.TurnsTogether != 5 {
		t.Fatalf("engine = %+v, err = %v", engine.ChatSettings, err)
	}
	for _, bad := range []ChatSettings{{Model: "--resume"}, {Model: "two words"}, {TurnsTogether: -1}, {TurnsTogether: 21}} {
		settings.Chat = bad
		if _, err := service.Save(settings); err == nil || !strings.Contains(err.Error(), "chat") {
			t.Errorf("%+v: err = %v", bad, err)
		}
	}
	settings.Chat = ChatSettings{}
	settings.Providers["claude"] = LaunchTemplate{Executable: executable}
	if _, err := service.Save(settings); err != nil {
		t.Fatal(err)
	}
	if _, err := service.ChatEngine(); err == nil {
		t.Fatal("a chat runs on a provider that is off")
	}
}

func TestAPageOfATranscriptKeepsWholeTextsAndPagesBackwards(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	long := strings.Repeat("x", claudeTurnMaxText+50)
	var lines strings.Builder
	for _, text := range []string{"one", "<b>two</b>", "<system-reminder>not the person</system-reminder>", long} {
		fmt.Fprintf(&lines, `{"type":"user","message":{"role":"user","content":%q}}`+"\n", text)
	}
	lines.WriteString(`{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"No response requested."}]}}` + "\n")
	if err := os.WriteFile(path, []byte(lines.String()), 0o600); err != nil {
		t.Fatal(err)
	}
	last, err := ReadClaudeTranscriptPage(path, 0, 2)
	if err != nil || last.Total != 3 || last.Before != 1 || len(last.Turns) != 2 || last.Turns[0].Text != "<b>two</b>" || last.Turns[1].Text != long {
		t.Fatalf("total %d before %d turns %d, err = %v", last.Total, last.Before, len(last.Turns), err)
	}
	older, err := ReadClaudeTranscriptPage(path, last.Before, 2)
	if err != nil || older.Before != 0 || len(older.Turns) != 1 || older.Turns[0].Text != "one" {
		t.Fatalf("older = %+v, err = %v", older, err)
	}
	if missing, err := ReadClaudeTranscriptPage(path+".gone", 0, 2); err != nil || missing.Turns == nil || missing.Total != 0 {
		t.Fatalf("missing = %+v, err = %v", missing, err)
	}
	if activity, _ := ReadClaudeTranscriptActivity(path, 10); len(activity) != 3 || len([]rune(activity[1].Text)) != claudeTurnMaxText+1 {
		t.Fatalf("the Conversation tab changed: %d entries", len(activity))
	}
}
