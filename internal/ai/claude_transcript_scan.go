package ai

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"kode-stream/internal/common/models"
)

// A file's scan is kept until the file changes, so board polling re-reads only active conversations. A scan older than
// the window that the lists show is dropped.
type claudeTranscriptCache struct {
	mu    sync.Mutex
	scans map[string]claudeTranscriptScan
}

var transcriptCache = &claudeTranscriptCache{scans: map[string]claudeTranscriptScan{}}

func (c *claudeTranscriptCache) scan(path string, info os.FileInfo, needles []string) (claudeTranscriptScan, error) {
	c.mu.Lock()
	cached, ok := c.scans[path]
	c.mu.Unlock()
	if ok && cached.size == info.Size() && cached.modified.Equal(info.ModTime()) && (needles == nil || cached.needles == needlesKey(needles)) {
		return cached, nil
	}
	scan := claudeTranscriptScan{size: info.Size(), modified: info.ModTime(), needles: needlesKey(needles), summary: ClaudeTranscript{SessionID: strings.TrimSuffix(filepath.Base(path), ".jsonl"), ItemIDs: []string{}}}
	scan.mentions = map[string]int{}
	err := readTranscriptLines(path, func(line claudeTranscriptLine, _ []byte) {
		if scan.cwd == "" && line.Cwd != "" {
			scan.cwd = line.Cwd
		}
		if line.Entrypoint != "" && (scan.entrypoint == "" || scan.entrypoint == claudeHeadlessEntrypoint) {
			scan.entrypoint = line.Entrypoint
		}
		if line.GitBranch != "" {
			scan.summary.Branch = line.GitBranch
		}
		if !line.Timestamp.IsZero() {
			if scan.summary.StartedAt.IsZero() {
				scan.summary.StartedAt = line.Timestamp
			}
			scan.summary.LastActiveAt = line.Timestamp
		}
		switch {
		case line.Type == "custom-title" && strings.TrimSpace(line.CustomTitle) != "":
			scan.title = shortTopic(line.CustomTitle)
		case line.Type == "ai-title" && strings.TrimSpace(line.AITitle) != "" && scan.title == "":
			scan.title = shortTopic(line.AITitle)
		case line.Type == "summary" && strings.TrimSpace(line.Summary) != "" && scan.title == "":
			scan.title = shortTopic(line.Summary)
		}
		_, turn := transcriptTurn(line)
		if turn {
			scan.summary.Messages++
		}
		authored := authoredText(line)
		if len(authored) == 0 {
			return
		}
		if scan.prompt == "" && turn && line.Type == "user" {
			scan.prompt = firstPromptLine(authored)
		}
		for _, needle := range needles {
			if mentions(authored, needle) {
				scan.mentions[needle]++
			}
		}
	})
	if err != nil {
		return claudeTranscriptScan{}, err
	}
	scan.summary.Topic = scan.title
	if scan.summary.Topic == "" {
		scan.summary.Topic = scan.prompt
	}
	if scan.summary.LastActiveAt.IsZero() {
		scan.summary.LastActiveAt = info.ModTime()
	}
	c.keep(path, scan)
	return scan, nil
}

func (c *claudeTranscriptCache) keep(path string, scan claudeTranscriptScan) {
	cutoff := time.Now().Add(-claudeTranscriptWindow)
	c.mu.Lock()
	defer c.mu.Unlock()
	for held, old := range c.scans {
		if old.modified.Before(cutoff) {
			delete(c.scans, held)
		}
	}
	c.scans[path] = scan
}

func needlesKey(needles []string) string { return "\x00" + strings.Join(needles, "\x00") }

func readTranscriptLines(path string, visit func(claudeTranscriptLine, []byte)) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 0, 64<<10), claudeTranscriptMaxLine)
	for scanner.Scan() {
		raw := scanner.Bytes()
		var line claudeTranscriptLine
		if json.Unmarshal(raw, &line) != nil {
			continue
		}
		visit(line, raw)
	}
	if errors.Is(scanner.Err(), bufio.ErrTooLong) {
		return nil
	}
	return scanner.Err()
}

// Only ticket-like identifiers count: a plain word such as "platform" would match any conversation.
func transcriptNeedles(items []models.ItemSummary) []string {
	seen := map[string]bool{}
	needles := []string{}
	for _, item := range items {
		identifier := strings.TrimSpace(item.Identifier)
		if !strings.ContainsAny(identifier, "0123456789") {
			identifier = ""
		}
		for _, needle := range []string{strings.Trim(item.ItemPath, "/"), identifier} {
			if len(needle) >= 3 && !seen[needle] {
				seen[needle] = true
				needles = append(needles, needle)
			}
		}
	}
	sort.Strings(needles)
	return needles
}

// matchedItemIDs lists the items a conversation names, the most named first: the page titles the conversation by the
// first. A plan the conversation only passes, in a git status or a list, comes after the one it works on.
func matchedItemIDs(items []models.ItemSummary, found map[string]int) []string {
	type match struct {
		id    string
		count int
	}
	matches := []match{}
	for _, item := range items {
		count := max(found[strings.Trim(item.ItemPath, "/")], found[strings.TrimSpace(item.Identifier)])
		if count > 0 {
			matches = append(matches, match{item.ID, count})
		}
	}
	sort.SliceStable(matches, func(i, j int) bool { return matches[i].count > matches[j].count })
	ids := make([]string, 0, len(matches))
	for _, candidate := range matches {
		ids = append(ids, candidate.id)
	}
	return ids
}

// Whole tokens only: PM-04 must not match PM-042.
func mentions(raw []byte, needle string) bool {
	for offset := 0; ; {
		index := bytes.Index(raw[offset:], []byte(needle))
		if index < 0 {
			return false
		}
		start, end := offset+index, offset+index+len(needle)
		if (start == 0 || !isTokenByte(raw[start-1])) && (end == len(raw) || !isTokenByte(raw[end])) {
			return true
		}
		offset = start + 1
	}
}

func isTokenByte(b byte) bool {
	return b == '-' || b == '_' || (b >= '0' && b <= '9') || (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}
