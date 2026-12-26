package domain

import (
	"crypto/rand"
	"encoding/hex"
	"time"
)

type SourceKind string

const (
	SourceJira      SourceKind = "jira"
	SourceGitHub    SourceKind = "github"
	SourceBitbucket SourceKind = "bitbucket"
	SourceLocal     SourceKind = "local"
	// A request's text came through the bot API and lives in the task. No scout lists it.
	SourceRequest SourceKind = "request"
)

type TaskState string

const (
	TaskDiscovered TaskState = "discovered"
	TaskRanked     TaskState = "ranked"
	TaskRunning    TaskState = "running"
	TaskBlocked    TaskState = "blocked"
	TaskDone       TaskState = "done"
	TaskDismissed  TaskState = "dismissed"
	TaskStale      TaskState = "stale"
	TaskCancelled  TaskState = "cancelled"
)

// Every field of Source is untrusted.
type Source struct {
	Kind      SourceKind `json:"kind"`
	Key       string     `json:"key"`
	URL       string     `json:"url"`
	Status    string     `json:"status,omitempty"`
	Labels    []string   `json:"labels"`
	Priority  string     `json:"priority,omitempty"`
	Assignee  string     `json:"assignee,omitempty"`
	UpdatedAt *time.Time `json:"updatedAt,omitempty"`
	Milestone string     `json:"milestone,omitempty"`
	Epic      string     `json:"epic,omitempty"`
	Reporter  *Person    `json:"reporter,omitempty"`
}

type Person struct {
	Name    string `json:"name"`
	Mention string `json:"mention,omitempty"`
}

// Every field of Comment is untrusted.
type Comment struct {
	ID        string    `json:"id"`
	Author    string    `json:"author"`
	CreatedAt time.Time `json:"createdAt"`
	Body      string    `json:"body"`
}

const (
	MaxTaskComments = 10
	MaxCommentBytes = 4 << 10
)

const MaxTaskBodyBytes = 16 << 10

// TaskPlan is the finished plan a start was given. The plan check reads it first, and no Planner writes another.
type TaskPlan struct {
	// Path is the plan's folder in the repository.
	Path string `json:"path"`
	// Commit holds the plan. The run's worktree is cut from it.
	Commit string `json:"commit"`
	// Branch is the branch that showed the plan at the start.
	Branch string `json:"branch,omitempty"`
}

type Task struct {
	ID               string    `json:"id"`
	WorkspaceID      string    `json:"workspaceId"`
	Source           Source    `json:"source"`
	Title            string    `json:"title"`
	Body             string    `json:"body,omitempty"`
	State            TaskState `json:"state"`
	Score            float64   `json:"score"`
	ScoreReasons     []string  `json:"scoreReasons"`
	PriorityOverride float64   `json:"priorityOverride"`
	Pinned           bool      `json:"pinned"`
	NeedsYou         bool      `json:"needsYou"`
	WaitingFor       string    `json:"waitingFor,omitempty"`
	StartRequested   bool      `json:"startRequested"`
	AskQuestions     *bool     `json:"askQuestions,omitempty"`
	// RequestID is the digest of the idempotency key a request was created with.
	RequestID string `json:"requestId,omitempty"`
	// Channel is where a request came from. A task that a source lists has none.
	Channel Channel   `json:"channel,omitempty"`
	Plan    *TaskPlan `json:"plan,omitempty"`
	// ResetAt is set while the task waits after a reset, until its next run.
	ResetAt          *time.Time `json:"resetAt,omitempty"`
	Note             string     `json:"note,omitempty"`
	RunID            string     `json:"runId,omitempty"`
	Attempts         int        `json:"attempts"`
	DependsOn        []string   `json:"dependsOn"`
	DependsOnKeys    []string   `json:"dependsOnKeys,omitempty"`
	EstimatedMinutes int        `json:"estimatedMinutes,omitempty"`
	Comments         []Comment  `json:"comments,omitempty"`
	MissedPolls      int        `json:"missedPolls,omitempty"`
	Revision         int64      `json:"revision"`
	DiscoveredAt     time.Time  `json:"discoveredAt"`
	UpdatedAt        time.Time  `json:"updatedAt"`
}

type Candidate struct {
	WorkspaceID      string
	Source           Source
	Title            string
	Body             string
	DependsOnKeys    []string
	EstimatedMinutes int
	Comments         []Comment
}

func NewID(prefix string) string {
	var buf [6]byte
	_, _ = rand.Read(buf[:])
	return prefix + "-" + hex.EncodeToString(buf[:])
}
