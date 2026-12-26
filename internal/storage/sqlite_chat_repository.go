package storage

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"kode-stream/internal/chat"
)

// leftWorkspace takes from a chat what it was given for the workspace that it leaves.
const leftWorkspace = `level = 'read', allowed_tools = '', item_key = ''`

type SQLiteChatRepository struct {
	db *sql.DB
}

const chatSelect = `SELECT id, owner_id, title, COALESCE(workspace_id, ''), linked_by, engine, conversation_id, transcript_path, state, failure, turns, cost_usd, conversation_cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, origin_conversation, origin_source, level, item_key, work_dir, allowed_tools, created_at, updated_at FROM chats`

func scanChat(row sqlRow) (chat.Chat, error) {
	var record chat.Chat
	var link chat.Link
	var origin chat.Origin
	var allowedTools, createdAt, updatedAt string
	err := row.Scan(&record.ID, &record.Owner, &record.Title, &link.WorkspaceID, &link.By, &record.Engine, &record.Conversation, &record.TranscriptPath, &record.State, &record.Failure, &record.Turns, &record.Usage.CostUSD, &record.ConversationCostUSD, &record.Usage.InputTokens, &record.Usage.OutputTokens, &record.Usage.CacheReadTokens, &record.Usage.CacheWriteTokens, &origin.Conversation, &origin.Source, &record.Level, &record.ItemKey, &record.WorkDir, &allowedTools, &createdAt, &updatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return chat.Chat{}, chat.ErrNotFound
	}
	if link.WorkspaceID != "" {
		record.Workspace = &link
	}
	if origin.Conversation != "" {
		record.Origin = &origin
	}
	if allowedTools != "" {
		record.AllowedTools = strings.Split(allowedTools, ",")
	}
	record.CreatedAt, record.UpdatedAt = parseTime(createdAt), parseTime(updatedAt)
	return record, err
}

func (r *SQLiteChatRepository) Create(ctx context.Context, record chat.Chat) error {
	var origin chat.Origin
	if record.Origin != nil {
		origin = *record.Origin
	}
	if record.Level == "" {
		record.Level = chat.LevelRead
	}
	_, err := r.db.ExecContext(ctx, `INSERT INTO chats (id, owner_id, title, engine, state, origin_conversation, origin_source, level, item_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, record.ID, record.Owner, record.Title, record.Engine, record.State, origin.Conversation, origin.Source, record.Level, record.ItemKey, harnessTime(record.CreatedAt), harnessTime(record.UpdatedAt))
	return err
}

func (r *SQLiteChatRepository) List(ctx context.Context, owner string) ([]chat.Chat, error) {
	rows, err := r.db.QueryContext(ctx, chatSelect+` WHERE owner_id = ? ORDER BY updated_at DESC, id`, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	chats := []chat.Chat{}
	for rows.Next() {
		record, err := scanChat(rows)
		if err != nil {
			return nil, err
		}
		chats = append(chats, record)
	}
	return chats, rows.Err()
}

func (r *SQLiteChatRepository) Get(ctx context.Context, owner, id string) (chat.Chat, error) {
	return scanChat(r.db.QueryRowContext(ctx, chatSelect+` WHERE id = ? AND owner_id = ?`, id, owner))
}

func (r *SQLiteChatRepository) Rename(ctx context.Context, owner, id, title string) error {
	return r.update(ctx, `UPDATE chats SET title = ? WHERE id = ? AND owner_id = ?`, title, id, owner)
}

func (r *SQLiteChatRepository) StartTurn(ctx context.Context, owner, id string, start chat.TurnStart) error {
	return r.update(ctx, `UPDATE chats SET state = ?, failure = '', title = CASE WHEN title = '' THEN ? ELSE title END, conversation_cost_usd = CASE WHEN conversation_id = ? THEN conversation_cost_usd ELSE 0 END, conversation_id = ?, transcript_path = ?, work_dir = ?, updated_at = ? WHERE id = ? AND owner_id = ?`,
		chat.StateAnswering, start.Title, start.Conversation, start.Conversation, start.TranscriptPath, start.WorkDir, harnessTime(start.At), id, owner)
}

func (r *SQLiteChatRepository) SetLevel(ctx context.Context, owner, id string, level chat.Level) error {
	return r.update(ctx, `UPDATE chats SET level = ?, allowed_tools = '' WHERE id = ? AND owner_id = ?`, level, id, owner)
}

func (r *SQLiteChatRepository) AllowTool(ctx context.Context, owner, id, tool string) error {
	return r.update(ctx, `UPDATE chats SET allowed_tools = CASE WHEN allowed_tools = '' THEN ? WHEN instr(',' || allowed_tools || ',', ',' || ? || ',') > 0 THEN allowed_tools ELSE allowed_tools || ',' || ? END WHERE id = ? AND owner_id = ?`, tool, tool, tool, id, owner)
}

func (r *SQLiteChatRepository) EndTurn(ctx context.Context, owner, id string, end chat.TurnEnd) error {
	return r.update(ctx, `UPDATE chats SET state = ?, failure = ?, turns = turns + ?, cost_usd = cost_usd + ?, conversation_cost_usd = ?, input_tokens = input_tokens + ?, output_tokens = output_tokens + ?, cache_read_tokens = cache_read_tokens + ?, cache_write_tokens = cache_write_tokens + ?, updated_at = ? WHERE id = ? AND owner_id = ?`,
		end.State, end.Failure, boolInt(end.Recorded), end.Usage.CostUSD, end.ConversationCostUSD, end.Usage.InputTokens, end.Usage.OutputTokens, end.Usage.CacheReadTokens, end.Usage.CacheWriteTokens, harnessTime(end.At), id, owner)
}

func (r *SQLiteChatRepository) Link(ctx context.Context, owner, id string, change chat.LinkChange) (*chat.TimelineEvent, string, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, "", err
	}
	defer func() { _ = tx.Rollback() }()
	record, err := scanChat(tx.QueryRowContext(ctx, chatSelect+` WHERE id = ? AND owner_id = ?`, id, owner))
	if err != nil {
		return nil, "", err
	}
	before := ""
	if record.Workspace != nil {
		before = record.Workspace.WorkspaceID
	}
	if change.Actor == chat.ActorAgent && before != "" {
		return nil, before, chat.ErrLinked
	}
	if change.WorkspaceID == before {
		return nil, before, nil
	}
	event := chat.TimelineEvent{Kind: chat.TimelineLinked, Actor: change.Actor, WorkspaceID: change.WorkspaceID, At: change.At}
	linkedBy := change.Actor
	if change.WorkspaceID == "" {
		event.Kind, event.WorkspaceID, linkedBy = chat.TimelineUnlinked, before, ""
	}
	if _, err := tx.ExecContext(ctx, `UPDATE chats SET workspace_id = NULLIF(?, ''), linked_by = ? WHERE id = ?`, change.WorkspaceID, linkedBy, id); err != nil {
		return nil, before, err
	}
	if before != "" {
		if _, err := tx.ExecContext(ctx, `UPDATE chats SET `+leftWorkspace+` WHERE id = ?`, id); err != nil {
			return nil, before, err
		}
	}
	result, err := tx.ExecContext(ctx, `INSERT INTO chat_events (chat_id, kind, actor, workspace_id, at) VALUES (?, ?, ?, ?, ?)`, id, event.Kind, event.Actor, event.WorkspaceID, harnessTime(event.At))
	if err != nil {
		return nil, before, err
	}
	if event.ID, err = result.LastInsertId(); err != nil {
		return nil, before, err
	}
	return &event, before, tx.Commit()
}

func (r *SQLiteChatRepository) Timeline(ctx context.Context, owner, id string) ([]chat.TimelineEvent, error) {
	if _, err := r.Get(ctx, owner, id); err != nil {
		return nil, err
	}
	rows, err := r.db.QueryContext(ctx, `SELECT seq, kind, actor, workspace_id, task_id, at FROM chat_events WHERE chat_id = ? ORDER BY seq`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	events := []chat.TimelineEvent{}
	for rows.Next() {
		var event chat.TimelineEvent
		var at string
		if err := rows.Scan(&event.ID, &event.Kind, &event.Actor, &event.WorkspaceID, &event.TaskID, &at); err != nil {
			return nil, err
		}
		event.At = parseTime(at)
		events = append(events, event)
	}
	return events, rows.Err()
}

func (r *SQLiteChatRepository) AddTask(ctx context.Context, owner, id string, added chat.TaskAdded) (*chat.TimelineEvent, error) {
	if _, err := r.Get(ctx, owner, id); err != nil {
		return nil, err
	}
	event := chat.TimelineEvent{Kind: chat.TimelineTaskCreated, Actor: chat.ActorAgent, WorkspaceID: added.WorkspaceID, TaskID: added.TaskID, At: added.At}
	// One statement checks and inserts. A chat that is deleted at this moment gets no event.
	result, err := r.db.ExecContext(ctx, `INSERT INTO chat_events (chat_id, kind, actor, workspace_id, task_id, at) SELECT id, ?, ?, ?, ?, ? FROM chats WHERE id = ? AND NOT EXISTS (SELECT 1 FROM chat_events WHERE chat_id = ? AND kind = ? AND task_id = ?)`,
		event.Kind, event.Actor, event.WorkspaceID, event.TaskID, harnessTime(event.At), id, id, event.Kind, event.TaskID)
	if err != nil {
		return nil, err
	}
	if rows, err := result.RowsAffected(); err != nil || rows == 0 {
		return nil, err
	}
	event.ID, err = result.LastInsertId()
	return &event, err
}

func (r *SQLiteChatRepository) TaskIDs(ctx context.Context, owner string) (map[string][]string, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT e.chat_id, e.task_id FROM chat_events e JOIN chats c ON c.id = e.chat_id WHERE c.owner_id = ? AND e.kind = ? ORDER BY e.seq`, owner, chat.TimelineTaskCreated)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	tasks := map[string][]string{}
	for rows.Next() {
		var chatID, taskID string
		if err := rows.Scan(&chatID, &taskID); err != nil {
			return nil, err
		}
		tasks[chatID] = append(tasks[chatID], taskID)
	}
	return tasks, rows.Err()
}

func (r *SQLiteChatRepository) TaskChat(ctx context.Context, owner, taskID string) (string, error) {
	var id string
	err := r.db.QueryRowContext(ctx, `SELECT c.id FROM chat_events e JOIN chats c ON c.id = e.chat_id WHERE c.owner_id = ? AND e.kind = ? AND e.task_id = ? ORDER BY e.seq LIMIT 1`, owner, chat.TimelineTaskCreated, taskID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", chat.ErrNotFound
	}
	return id, err
}

// unlinkChats moves the chats of a workspace that goes away to No Workspace. Their events name no actor: nobody unlinked
// the chats.
func unlinkChats(tx *sql.Tx, workspaceID string, at time.Time) error {
	if _, err := tx.Exec(`INSERT INTO chat_events (chat_id, kind, workspace_id, at) SELECT id, ?, workspace_id, ? FROM chats WHERE workspace_id = ? ORDER BY id`, chat.TimelineUnlinked, harnessTime(at), workspaceID); err != nil {
		return err
	}
	_, err := tx.Exec(`UPDATE chats SET workspace_id = NULL, linked_by = '', `+leftWorkspace+` WHERE workspace_id = ?`, workspaceID)
	return err
}

func (r *SQLiteChatRepository) update(ctx context.Context, query string, args ...any) error {
	result, err := r.db.ExecContext(ctx, query, args...)
	return foundChat(result, err)
}

func foundChat(result sql.Result, err error) error {
	if err != nil {
		return err
	}
	rows, err := result.RowsAffected()
	if err == nil && rows == 0 {
		return chat.ErrNotFound
	}
	return err
}

func (r *SQLiteChatRepository) Delete(ctx context.Context, owner, id string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	result, err := tx.ExecContext(ctx, `DELETE FROM chats WHERE id = ? AND owner_id = ?`, id, owner)
	if err := foundChat(result, err); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM chat_events WHERE chat_id = ?`, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM chat_notes WHERE chat_id = ?`, id); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *SQLiteChatRepository) Notes(ctx context.Context, id string) ([]chat.Note, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT id, x, y, width, height, color, text FROM chat_notes WHERE chat_id = ? ORDER BY position`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var notes []chat.Note
	for rows.Next() {
		var note chat.Note
		if err := rows.Scan(&note.ID, &note.X, &note.Y, &note.Width, &note.Height, &note.Color, &note.Text); err != nil {
			return nil, err
		}
		notes = append(notes, note)
	}
	return notes, rows.Err()
}

func (r *SQLiteChatRepository) SetNotes(ctx context.Context, id string, notes []chat.Note) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `DELETE FROM chat_notes WHERE chat_id = ?`, id); err != nil {
		return err
	}
	for position, note := range notes {
		if _, err := tx.ExecContext(ctx, `INSERT INTO chat_notes (chat_id, id, position, x, y, width, height, color, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			id, note.ID, position, note.X, note.Y, note.Width, note.Height, note.Color, note.Text); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *SQLiteChatRepository) Interrupt(ctx context.Context) (int, error) {
	result, err := r.db.ExecContext(ctx, `UPDATE chats SET state = ? WHERE state = ?`, chat.StateInterrupted, chat.StateAnswering)
	if err != nil {
		return 0, err
	}
	rows, err := result.RowsAffected()
	return int(rows), err
}

func (r *SQLiteChatRepository) TranscriptPaths(ctx context.Context) ([]string, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT transcript_path FROM chats WHERE transcript_path <> ''`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	paths := []string{}
	for rows.Next() {
		var path string
		if err := rows.Scan(&path); err != nil {
			return nil, err
		}
		paths = append(paths, path)
	}
	return paths, rows.Err()
}
