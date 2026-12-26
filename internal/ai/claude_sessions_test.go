package ai

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"
)

const (
	conversationD = "44444444-4444-4444-8444-444444444444"
	conversationE = "55555555-5555-4555-8555-555555555555"
	startedAt     = "Wed Dec  2 08:05:04 2026"
)

func claudeSessionsHome(t *testing.T) string {
	t.Helper()
	config := t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", config)
	return config
}

// writeSession files a conversation as Claude Code does, and dates the file age ago.
func writeSession(t *testing.T, config, directory, id, entrypoint string, age time.Duration, lines ...string) string {
	t.Helper()
	folder := filepath.Join(config, "projects", claudeProjectDirName(directory))
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	at := time.Now().Add(-age).UTC()
	first := fmt.Sprintf(`{"type":"user","sessionId":%q,"cwd":%q,"entrypoint":%q,"timestamp":%q,"message":{"role":"user","content":"Look at the plan"}}`, id, directory, entrypoint, at.Format(time.RFC3339))
	path := filepath.Join(folder, id+".jsonl")
	if err := os.WriteFile(path, []byte(strings.Join(append([]string{first}, lines...), "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, at, at); err != nil {
		t.Fatal(err)
	}
	return path
}

func writeRegistryEntry(t *testing.T, config string, pid int, id, status, name, nameSource string) {
	t.Helper()
	folder := filepath.Join(config, "sessions")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	entry := fmt.Sprintf(`{"pid":%d,"sessionId":%q,"status":%q,"procStart":%q,"name":%q,"nameSource":%q}`, pid, id, status, startedAt, name, nameSource)
	if err := os.WriteFile(filepath.Join(folder, fmt.Sprintf("%d.json", pid)), []byte(entry), 0o600); err != nil {
		t.Fatal(err)
	}
}

func listedSessions(t *testing.T, sessions *ClaudeSessions) map[string]ClaudeSession {
	t.Helper()
	found, err := sessions.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	byID := map[string]ClaudeSession{}
	for _, session := range found {
		byID[session.ID] = session
	}
	if len(byID) != len(found) {
		t.Fatalf("an id is listed twice: %+v", found)
	}
	return byID
}

func TestClaudeSessionsAreThePersonsConversationsOfEveryFolder(t *testing.T) {
	config := claudeSessionsHome(t)
	writeSession(t, config, "/work/shop", conversationA, "claude-desktop", time.Hour, `{"type":"custom-title","customTitle":"Fix the cart"}`, `{"type":"ai-title","aiTitle":"Cart work"}`)
	writeSession(t, config, "/elsewhere", conversationB, "cli", 2*time.Hour, `{"type":"ai-title","aiTitle":"Notes about the garden"}`)
	// A tool started it and a person went on with it.
	writeSession(t, config, "/work/shop", conversationC, "sdk-cli", 3*time.Hour, `{"type":"user","entrypoint":"cli","message":{"role":"user","content":"Go on"}}`)
	writeSession(t, config, "/old", conversationD, "cli", 15*24*time.Hour)

	found, err := NewClaudeSessions(nil).List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(found) != 3 || found[0].ID != conversationA || found[1].ID != conversationB || found[2].ID != conversationC {
		t.Fatalf("sessions = %+v, want A, B and C, the last active first", found)
	}
	if a := found[0]; a.Title != "Fix the cart" || a.Directory != "/work/shop" || a.Entrypoint != ClaudeDesktopEntrypoint || a.Messages != 1 || a.State != "" || time.Since(a.UpdatedAt) < 59*time.Minute {
		t.Fatalf("A = %+v", a)
	}
	if b, c := found[1], found[2]; b.Title != "Notes about the garden" || b.Entrypoint != "cli" || c.Title != "Look at the plan" || c.Entrypoint != "cli" || c.Messages != 2 {
		t.Fatalf("B = %+v, C = %+v", b, c)
	}
}

func TestClaudeSessionsLeaveOutWhatKodeStreamAndToolsStarted(t *testing.T) {
	config := claudeSessionsHome(t)
	data, worktrees := t.TempDir(), t.TempDir()
	// Claude Code records the real path of a directory that Kode Stream may know by a link.
	link := filepath.Join(t.TempDir(), "data")
	if err := os.Symlink(data, link); err != nil {
		t.Fatal(err)
	}
	realData, err := filepath.EvalSymlinks(data)
	if err != nil {
		t.Fatal(err)
	}
	records := newMemorySessionRecords()
	now := time.Now().UTC()
	if _, err := records.Upsert(SessionRecord{ID: "embedded-" + conversationC + "-again", WorkspaceID: "any", Provider: "claude", Intent: "resume", RequestedBranch: "main", State: StateExited, StartedAt: now, LastKnownAt: now}); err != nil {
		t.Fatal(err)
	}
	// Both directories are gone, as after a delete.
	writeSession(t, config, filepath.Join(realData, "chats", "one"), conversationA, "cli", time.Hour)
	writeSession(t, config, filepath.Join(worktrees, "run"), conversationB, "cli", time.Hour)
	writeSession(t, config, "/work/shop", conversationC, "cli", time.Hour)
	writeSession(t, config, "/work/shop", conversationD, "sdk-cli", time.Hour)
	writeSession(t, config, realData+"-beside", conversationE, "cli", time.Hour)

	found := listedSessions(t, NewClaudeSessions(records, link, worktrees))
	if _, ok := found[conversationE]; len(found) != 1 || !ok {
		t.Fatalf("sessions = %+v, want only E, which is beside the data directory", found)
	}
	for _, id := range []string{conversationA, conversationB, conversationC, conversationD} {
		if _, err := NewClaudeSessions(records, link, worktrees).Page(context.Background(), id, 0, 10); !errors.Is(err, ErrNotFound) {
			t.Errorf("%s: err = %v, want ErrNotFound", id, err)
		}
	}
}

func TestConversationsThatAreLeftOutTakeNoPlaceInTheList(t *testing.T) {
	config := claudeSessionsHome(t)
	id := func(kind, number int) string { return fmt.Sprintf("%08d-0000-4000-8000-%012d", kind, number) }
	for number := range claudeTranscriptMaxFiles + 5 {
		writeSession(t, config, "/tool", id(1, number), "sdk-cli", time.Minute)
		writeSession(t, config, "/work", id(2, number), "cli", time.Hour+time.Duration(number)*time.Minute)
	}
	found := listedSessions(t, NewClaudeSessions(nil))
	if _, oldest := found[id(2, claudeTranscriptMaxFiles)]; len(found) != claudeTranscriptMaxFiles || oldest {
		t.Fatalf("%d sessions, want the %d that changed last", len(found), claudeTranscriptMaxFiles)
	}
}

// A copy of a transcript makes one id appear in two project folders.
func TestOneIdInTwoFoldersIsOneSessionFromTheFileThatChangedLast(t *testing.T) {
	config := claudeSessionsHome(t)
	writeSession(t, config, "/copy", conversationA, "cli", 2*time.Hour)
	writeSession(t, config, "/work", conversationA, "claude-desktop", time.Hour, `{"type":"assistant","message":{"role":"assistant","content":"The newer answer"}}`)
	sessions := NewClaudeSessions(nil)
	if a := listedSessions(t, sessions)[conversationA]; a.Directory != "/work" || a.Messages != 2 {
		t.Fatalf("A = %+v, want the file of /work", a)
	}
	page, err := sessions.Page(context.Background(), conversationA, 0, 10)
	if err != nil || len(page.Turns) != 2 || page.Turns[1].Text != "The newer answer" {
		t.Fatalf("page = %+v err=%v", page, err)
	}
}

func TestAClaudeSessionIsFoundByItsIdInTheListOnly(t *testing.T) {
	config := claudeSessionsHome(t)
	writeSession(t, config, "/work", conversationA, "cli", time.Hour)
	outside := filepath.Join(t.TempDir(), conversationB+".jsonl")
	if err := os.WriteFile(outside, []byte(`{"type":"user","message":{"role":"user","content":"secret"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	folder := filepath.Join(config, "projects", "-work")
	if err := os.Symlink(outside, filepath.Join(folder, conversationB+".jsonl")); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{conversationB, conversationC, "", "..", "../-work/" + conversationA, strings.TrimSuffix(outside, ".jsonl")} {
		if page, err := NewClaudeSessions(nil).Page(context.Background(), id, 0, 10); !errors.Is(err, ErrNotFound) || len(page.Turns) != 0 {
			t.Errorf("%q: page = %+v err=%v, want ErrNotFound", id, page, err)
		}
	}
}

func TestOnlyALiveProcessGivesAClaudeSessionAState(t *testing.T) {
	config := claudeSessionsHome(t)
	for number, id := range []string{conversationA, conversationB, conversationC, conversationD} {
		writeSession(t, config, "/work", id, "claude-desktop", time.Duration(number+1)*time.Hour)
	}
	writeRegistryEntry(t, config, 101, conversationA, "busy", "Cart work", "user")
	writeRegistryEntry(t, config, 102, conversationB, "idle", "work-b4", "derived")
	// Killed: its process is gone. Reused: another process has its pid.
	writeRegistryEntry(t, config, 103, conversationC, "busy", "Killed", "user")
	writeRegistryEntry(t, config, 104, conversationD, "busy", "Reused", "user")
	// Neither names a process of the registry.
	for _, name := range []string{"101.key", "notes.json"} {
		if err := os.WriteFile(filepath.Join(config, "sessions", name), []byte("{"), 0o000); err != nil {
			t.Fatal(err)
		}
	}

	sessions := NewClaudeSessions(nil)
	asked := [][]int{}
	sessions.startsOf = func(_ context.Context, pids []int) map[int]string {
		asked = append(asked, pids)
		return map[int]string{101: startedAt + "    ", 102: "Wed Dec 2 08:05:04 2026", 104: "Wed Dec  2 09:00:00 2026"}
	}
	found := listedSessions(t, sessions)
	if want := [][]int{{101, 102, 103, 104}}; !reflect.DeepEqual(asked, want) {
		t.Errorf("one list asked for the processes %v, want one question %v", asked, want)
	}
	for id, want := range map[string]struct {
		state ClaudeSessionState
		title string
	}{
		conversationA: {ClaudeSessionWorking, "Cart work"},
		conversationB: {ClaudeSessionOpen, "Look at the plan"},
		conversationC: {"", "Look at the plan"},
		conversationD: {"", "Look at the plan"},
	} {
		if got := found[id]; got.State != want.state || got.Title != want.title {
			t.Errorf("%s: state %q title %q, want %q %q", id, got.State, got.Title, want.state, want.title)
		}
	}

	// A system without `ps` knows no start, and an entry may miss it too. The two do not match.
	entry := fmt.Sprintf(`{"pid":105,"sessionId":%q,"status":"busy"}`, conversationA)
	if err := os.WriteFile(filepath.Join(config, "sessions", "105.json"), []byte(entry), 0o600); err != nil {
		t.Fatal(err)
	}
	sessions.startsOf = func(context.Context, []int) map[int]string { return nil }
	for id, session := range listedSessions(t, sessions) {
		if session.State != "" {
			t.Errorf("%s: state %q without a process", id, session.State)
		}
	}
}

func TestProcessStartIsTheTimeInUTC(t *testing.T) {
	if _, err := exec.LookPath("ps"); err != nil || runtime.GOOS == "windows" {
		t.Skip("this system has no ps")
	}
	t.Setenv("TZ", "Asia/Tokyo")
	child := exec.Command("sleep", "30")
	if err := child.Start(); err != nil {
		t.Fatal(err)
	}
	pid := child.Process.Pid
	starts := processStarts(context.Background(), []int{pid, os.Getpid()})
	got := strings.Join(strings.Fields(starts[pid]), " ")
	if starts[os.Getpid()] == "" {
		t.Errorf("starts = %v, want one for each process", starts)
	}
	_ = child.Process.Kill()
	_ = child.Wait()
	at, err := time.Parse("Mon Jan 2 15:04:05 2006", got)
	if err != nil || time.Since(at).Abs() > time.Minute {
		t.Fatalf("start = %q, err=%v", got, err)
	}
	after := processStarts(context.Background(), []int{pid, os.Getpid()})
	if _, has := after[pid]; has || after[os.Getpid()] == "" {
		t.Fatalf("after its end: %v, want this test's process alone", after)
	}
}

// archivedRecord in place of a parent files a session that the person put away.
const archivedRecord = "archived"

// writeDesktopRecord files what Claude Desktop keeps about one of its sessions.
func writeDesktopRecord(t *testing.T, directory, id, conversation, parent string) {
	t.Helper()
	folder := filepath.Join(directory, "account", "organization")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	record := fmt.Sprintf(`{"sessionId":%q,"cliSessionId":%q,"title":"A title","isArchived":false}`, id, conversation)
	if parent == archivedRecord {
		record = fmt.Sprintf(`{"sessionId":%q,"cliSessionId":%q,"isArchived":true}`, id, conversation)
	} else if parent != "" {
		record = fmt.Sprintf(`{"sessionId":%q,"cliSessionId":%q,"spawnedFrom":{"sessionId":%q,"name":"a-name"}}`, id, conversation, parent)
	}
	if err := os.WriteFile(filepath.Join(folder, id+".json"), []byte(record), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestASessionNamesTheListedSessionItWasStartedFrom(t *testing.T) {
	config := claudeSessionsHome(t)
	const conversationF = "66666666-6666-4666-8666-666666666666"
	writeSession(t, config, "/work/shop", conversationD, ClaudeDesktopEntrypoint, time.Hour)
	writeSession(t, config, "/work/shop", conversationE, ClaudeDesktopEntrypoint, 2*time.Hour)
	writeSession(t, config, "/work/shop", conversationF, ClaudeDesktopEntrypoint, 3*time.Hour)
	desktop := t.TempDir()
	writeDesktopRecord(t, desktop, "local_parent", conversationD, "")
	writeDesktopRecord(t, desktop, "local_child", conversationE, "local_parent")
	// Its parent has no record, so it stands alone.
	writeDesktopRecord(t, desktop, "local_orphan", conversationF, "local_gone")
	if err := os.WriteFile(filepath.Join(desktop, "account", "organization", "local_broken.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	sessions := NewClaudeSessions(nil)
	sessions.desktop.directory = desktop
	listed, err := sessions.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	parents := map[string]string{}
	for _, session := range listed {
		parents[session.ID] = session.ParentID
	}
	if want := map[string]string{conversationD: "", conversationE: conversationD, conversationF: ""}; !reflect.DeepEqual(parents, want) {
		t.Fatalf("parents = %v, want %v", parents, want)
	}

	sessions.desktop.directory = filepath.Join(desktop, "missing")
	listed, err = sessions.List(context.Background())
	if err != nil || len(listed) != 3 || listed[1].ParentID != "" {
		t.Fatalf("without Claude Desktop's records: %v, %+v", err, listed)
	}
}

func TestClaudeDesktopsRecordsAreReadAgainOnlyWhenTheyChangeAndForgottenWhenTheyGo(t *testing.T) {
	directory := t.TempDir()
	writeDesktopRecord(t, directory, "local_kept", conversationD, archivedRecord)
	writeDesktopRecord(t, directory, "local_gone", conversationE, archivedRecord)
	records := &desktopRecords{directory: directory}
	if archived := records.sessions().hidden; len(archived) != 2 || len(records.held) != 2 {
		t.Fatalf("archived = %v, held = %d", archived, len(records.held))
	}
	folder := filepath.Join(directory, "account", "organization")
	kept := filepath.Join(folder, "local_kept.json")
	info, err := os.Stat(kept)
	if err != nil {
		t.Fatal(err)
	}
	// The size and the time stay, so the text is not read again.
	if err := os.WriteFile(kept, []byte(strings.Repeat(" ", int(info.Size()))), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(kept, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(folder, "local_gone.json")); err != nil {
		t.Fatal(err)
	}
	if archived := records.sessions().hidden; !reflect.DeepEqual(archived, map[string]bool{conversationD: true}) || len(records.held) != 1 {
		t.Fatalf("archived = %v, held = %d", archived, len(records.held))
	}
	writeDesktopRecord(t, directory, "local_kept", conversationD, "")
	if archived := records.sessions().hidden; len(archived) != 0 {
		t.Fatalf("a changed record was not read again: %v", archived)
	}
}

func TestASessionThatThePersonArchivedInClaudeDesktopIsNotListed(t *testing.T) {
	config := claudeSessionsHome(t)
	writeSession(t, config, "/work/shop", conversationD, ClaudeDesktopEntrypoint, time.Hour)
	writeSession(t, config, "/work/shop", conversationE, ClaudeDesktopEntrypoint, 2*time.Hour)
	desktop := t.TempDir()
	writeDesktopRecord(t, desktop, "local_put_away", conversationD, archivedRecord)
	// The session it was started from is put away, so it stands alone.
	writeDesktopRecord(t, desktop, "local_child", conversationE, "local_put_away")
	sessions := NewClaudeSessions(nil)
	sessions.desktop.directory = desktop
	listed := listedSessions(t, sessions)
	if e, has := listed[conversationE]; len(listed) != 1 || !has || e.ParentID != "" {
		t.Fatalf("sessions = %+v, want E alone", listed)
	}
	if _, err := sessions.Page(context.Background(), conversationD, 0, 10); !errors.Is(err, ErrNotFound) {
		t.Fatalf("the page of an archived session: %v, want ErrNotFound", err)
	}
	if _, err := sessions.Page(context.Background(), conversationE, 0, 10); err != nil {
		t.Fatal(err)
	}
}

func TestAConversationThatASessionOfClaudeDesktopLeftIsNotListed(t *testing.T) {
	config := claudeSessionsHome(t)
	const conversationF = "66666666-6666-4666-8666-666666666666"
	writeSession(t, config, "/work/shop", conversationD, ClaudeDesktopEntrypoint, time.Hour)
	writeSession(t, config, "/work/shop", conversationE, ClaudeDesktopEntrypoint, 2*time.Hour)
	writeSession(t, config, "/work/shop", conversationF, ClaudeDesktopEntrypoint, 3*time.Hour)
	desktop := t.TempDir()
	folder := filepath.Join(desktop, "account", "organization")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	// The person rewound this session: it goes on in D, and E holds what it left. F is another session's now.
	rewound := fmt.Sprintf(`{"sessionId":"local_rewound","cliSessionId":%q,"priorCliSessionIds":[%q,%q]}`, conversationD, conversationE, conversationF)
	if err := os.WriteFile(filepath.Join(folder, "local_rewound.json"), []byte(rewound), 0o600); err != nil {
		t.Fatal(err)
	}
	writeDesktopRecord(t, desktop, "local_other", conversationF, "")
	sessions := NewClaudeSessions(nil)
	sessions.desktop.directory = desktop
	listed := listedSessions(t, sessions)
	if _, left := listed[conversationE]; len(listed) != 2 || left {
		t.Fatalf("sessions = %+v, want D and F", listed)
	}
	if _, err := sessions.Page(context.Background(), conversationE, 0, 10); !errors.Is(err, ErrNotFound) {
		t.Fatalf("the page of a conversation that its session left: %v, want ErrNotFound", err)
	}
	if _, err := sessions.Page(context.Background(), conversationF, 0, 10); err != nil {
		t.Fatal(err)
	}
}

func TestARecordWhoseLeftConversationsAreOfAnotherKindKeepsItsOtherFields(t *testing.T) {
	directory := t.TempDir()
	if err := os.WriteFile(filepath.Join(directory, "local_odd.json"), []byte(fmt.Sprintf(`{"sessionId":"local_odd","cliSessionId":%q,"isArchived":true,"priorCliSessionIds":[{"id":%q}]}`, conversationD, conversationE)), 0o600); err != nil {
		t.Fatal(err)
	}
	records := &desktopRecords{directory: directory}
	if hidden := records.sessions().hidden; !reflect.DeepEqual(hidden, map[string]bool{conversationD: true}) {
		t.Fatalf("hidden = %v, want the archived conversation alone", hidden)
	}
}

func TestSessionsThatNameEachOtherHaveNoParent(t *testing.T) {
	sessions := []ClaudeSession{{ID: "a"}, {ID: "b"}, {ID: "c"}}
	withParents(sessions, map[string]string{"a": "b", "b": "a", "c": "a"})
	if sessions[0].ParentID != "" || sessions[1].ParentID != "" || sessions[2].ParentID != "a" {
		t.Fatalf("parents = %q %q %q", sessions[0].ParentID, sessions[1].ParentID, sessions[2].ParentID)
	}
}
