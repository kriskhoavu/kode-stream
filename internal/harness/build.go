package harness

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"

	"kode-stream/internal/cliprocess"
	"kode-stream/internal/harness/application/brief"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/ports"
)

var protectedPaths = []string{".git/", ".harness/", ".claude/", ".kode-stream/", ".github/workflows/"}

var planScope = []string{"plans/"}

func scopeFor(role domain.Role, settings domain.Settings, workspaceID string) []string {
	if role == domain.RolePlanner {
		return planScope
	}
	if workspace, ok := settings.Workspace(workspaceID); ok {
		return workspace.Scope
	}
	return nil
}

func inScope(path string, scope []string) bool {
	for _, protected := range protectedPaths {
		if strings.HasPrefix(path, protected) || path+"/" == protected {
			return false
		}
	}
	if len(scope) == 0 {
		return true
	}
	for _, prefix := range scope {
		prefix = strings.TrimSpace(prefix)
		if path == strings.TrimSuffix(prefix, "/") || (strings.HasSuffix(prefix, "/") && strings.HasPrefix(path, prefix)) || strings.HasPrefix(path, strings.TrimSuffix(prefix, "/")+"/") {
			return true
		}
	}
	return false
}

func (s *Service) afterProducer(ctx context.Context, run domain.Run, agentRun domain.AgentRun, settings domain.Settings, lease time.Duration) ([]string, *domain.GateRun, error) {
	if s.worktrees == nil {
		return nil, nil, nil
	}
	files, _, err := s.worktrees.Diff(ctx, run.WorktreePath, "HEAD")
	if err != nil {
		return nil, nil, err
	}
	scope := scopeFor(agentRun.Role, settings, run.WorkspaceID)
	if len(scope) > 0 && run.PlanPath != "" && agentRun.Role != domain.RolePlanner {
		scope = append(append([]string{}, scope...), strings.TrimSuffix(run.PlanPath, "/")+"/")
	}
	outside, err := s.restoreOutOfScope(ctx, run, files, scope)
	if err != nil || agentRun.Role == domain.RolePlanner {
		return outside, nil, err
	}
	workspace, _ := settings.Workspace(run.WorkspaceID)
	gate, ran := s.runTests(ctx, run, workspace.VerificationCommands, 1, lease, func() bool { return s.heartbeat(ctx, agentRun.ID, lease) })
	if !ran {
		return outside, nil, errors.New("the run was stopped before its tests ran")
	}
	// A verification command is the repository's own code. What it wrote outside the scope is not committed either.
	files, _, err = s.worktrees.Diff(ctx, run.WorktreePath, "HEAD")
	if err != nil {
		return outside, gate, err
	}
	if _, err := s.restoreOutOfScope(ctx, run, files, scope); err != nil {
		return outside, gate, err
	}
	return outside, gate, nil
}

func (s *Service) restoreOutOfScope(ctx context.Context, run domain.Run, files []ports.DiffFile, scope []string) ([]string, error) {
	var outside []string
	for _, file := range files {
		if !inScope(file.Path, scope) {
			outside = append(outside, file.Path)
		}
	}
	if len(outside) == 0 {
		return nil, nil
	}
	return outside, s.worktrees.RestorePaths(ctx, run.WorktreePath, "HEAD", outside)
}

func runGate(ctx context.Context, dir string, commands []string, timeout time.Duration) *domain.GateRun {
	started := time.Now()
	gate := &domain.GateRun{Passed: true}
	for _, command := range commands {
		gate.Command = command
		exitCode, output := runCommand(ctx, dir, command, timeout)
		gate.ExitCode = exitCode
		if exitCode != 0 {
			gate.Passed = false
			gate.LogTail = tail(output, domain.MaxLogTailBytes)
			break
		}
	}
	if len(commands) == 0 {
		gate.Command = ""
	}
	gate.DurationMs = time.Since(started).Milliseconds()
	return gate
}

// Verification commands need the developer's toolchains, but never the harness's secrets. A server with sign-in has
// sealed its environment by now, so its commands inherit no setting and no credential at all.
func gateEnvironment() []string {
	var env []string
	for _, entry := range os.Environ() {
		if strings.HasPrefix(entry, "KS_HARNESS_") {
			continue
		}
		env = append(env, entry)
	}
	return env
}

func runCommand(ctx context.Context, dir, command string, timeout time.Duration) (int, string) {
	if timeout <= 0 {
		timeout = 30 * time.Minute
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd, release, err := cliprocess.Command("sh", "-c", command)
	if err != nil {
		return -1, err.Error()
	}
	defer release()
	cmd.Dir = dir
	cmd.Env = gateEnvironment()
	output := cliprocess.NewRing(domain.MaxLogTailBytes * 4)
	cmd.Stdout, cmd.Stderr = output, output
	cliprocess.Prepare(cmd)
	if err := cmd.Start(); err != nil {
		return -1, err.Error()
	}
	done := make(chan struct{})
	stop := cliprocess.NewStop(cmd, done)
	go func() {
		select {
		case <-ctx.Done():
			stop.Terminate()
		case <-done:
		}
	}()
	err = cmd.Wait()
	close(done)
	if ctx.Err() != nil {
		return -1, output.String() + "\n[stopped: " + ctx.Err().Error() + "]"
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		return exit.ExitCode(), output.String()
	}
	if err != nil {
		return -1, output.String() + "\n" + err.Error()
	}
	return 0, output.String()
}

func tail(text string, limit int) string {
	data := []byte(text)
	if len(data) <= limit {
		return text
	}
	data = data[len(data)-limit:]
	if index := bytes.IndexByte(data, '\n'); index >= 0 && index < 200 {
		data = data[index+1:]
	}
	return string(bytes.ToValidUTF8(data, nil))
}

func commitMessage(run domain.Run, what string) string {
	title := strings.TrimSpace(run.Title)
	if title == "" {
		title = "Apply the harness run"
	}
	subject := fmt.Sprintf("%s: %s%s", run.SourceKey, what, title)
	if len([]rune(subject)) > 100 {
		subject = string([]rune(subject)[:100])
	}
	return subject + "\n\nCommitted by the Kode Stream harness for run " + run.ID + "."
}

func (s *Service) commitRun(ctx context.Context, run domain.Run, what string) (string, error) {
	if s.worktrees == nil || run.WorktreePath == "" {
		return "", nil
	}
	// A reviewer's tests and the QA commands run the repository's code after the scope check, and a commit takes
	// every file. So no protected path reaches a commit, whoever wrote it.
	files, _, err := s.worktrees.Diff(ctx, run.WorktreePath, "HEAD")
	if err != nil {
		return "", err
	}
	if _, err := s.restoreOutOfScope(ctx, run, files, nil); err != nil {
		return "", err
	}
	return s.worktrees.Commit(ctx, run.WorktreePath, commitMessage(run, what))
}

func (st *step) advanceBuild(agentRun domain.AgentRun) {
	if agentRun.Role == domain.RoleQAFixer {
		st.advanceFix(agentRun)
		return
	}
	round := st.round(st.stage.Round)
	round.ProducerAgentRunID = agentRun.ID
	if len(agentRun.OutOfScope) > 0 {
		st.stage.Findings = append(st.stage.Findings, domain.Finding{Severity: "advisory", Title: "Changes outside the scope were reverted", Detail: boundedText(strings.Join(agentRun.OutOfScope, ", "), domain.MaxDetailChars), Round: st.stage.Round})
		st.stage.Advisory++
	}
	if gate := agentRun.HarnessGate; gate != nil && !gate.Passed {
		st.stage.Findings = append(st.stage.Findings, domain.Finding{Severity: "blocking", Title: "Verification failed: " + boundedText(gate.Command, 160), Detail: boundedText(tail(gate.LogTail, domain.MaxDetailChars), domain.MaxDetailChars), Round: st.stage.Round})
		round.Blocking++
		st.stage.Blocking = round.Blocking
		st.event(domain.EventStageRound, st.stage.ID, map[string]any{"kind": st.stage.Kind, "round": st.stage.Round, "gate": "failed"})
		if st.stage.Round >= st.stage.MaxRounds {
			st.block("verification still failed after " + fmt.Sprint(st.stage.MaxRounds) + " build rounds.")
			return
		}
		st.stage.Round++
		st.enqueue(domain.RoleCoder, false)
		return
	}
	st.enqueue(domain.RoleCodeReviewer, false)
}

func (st *step) reviewApproved(agentRun domain.AgentRun) {
	if agentRun.Commit != "" {
		st.event(domain.EventStageRound, st.stage.ID, map[string]any{"kind": st.stage.Kind, "round": st.stage.Round, "commit": agentRun.Commit})
	}
	st.pass()
}

func (s *Service) decorateBrief(ctx context.Context, input brief.Input, run domain.Run, stage domain.Stage, agentRun domain.AgentRun) brief.Input {
	settings := s.settingsNow(ctx)
	if producer(agentRun.Role) {
		input.Scope = scopeFor(agentRun.Role, settings, run.WorkspaceID)
	}
	if workspace, ok := settings.Workspace(run.WorkspaceID); ok {
		if step, mapped := workspace.Procedure[agentRun.Role]; mapped {
			input.Procedure = brief.Procedure{Skill: step.Skill, Track: step.Track}
		}
	}
	if agentRun.Role == domain.RoleCoder && stage.Round > 1 {
		previous, err := s.repository.ListAgentRuns(ctx, domain.AgentRunFilter{StageID: stage.ID, States: []domain.AgentRunState{domain.AgentSucceeded}})
		if err == nil {
			for _, candidate := range previous {
				if candidate.Role == domain.RoleCoder && candidate.Round == stage.Round-1 && candidate.HarnessGate != nil && !candidate.HarnessGate.Passed {
					input.LogTail = candidate.HarnessGate.LogTail
				}
			}
		}
	}
	return s.decorateFix(ctx, input, stage, agentRun)
}
