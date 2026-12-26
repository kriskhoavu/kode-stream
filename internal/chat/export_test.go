package chat

import "time"

// SetLimits shortens how long a turn may work and how long a question waits.
func (s *Service) SetLimits(turn, question time.Duration) {
	s.turnTimeout, s.questionTimeout = turn, question
}
