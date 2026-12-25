package tailscale

import (
	"os"

	"kode-stream/internal/cliprocess"
)

// Process is a running serve.
type Process interface {
	// Ended closes when the process is gone.
	Ended() <-chan struct{}
	// Stop ends the process and waits for it.
	Stop()
}

// Start runs the CLI at path with args as a child that ends with the server.
type Start func(path string, args ...string) (Process, error)

type process struct {
	ended   chan struct{}
	stop    *cliprocess.Stop
	release func()
}

func (p *process) Ended() <-chan struct{} { return p.ended }

func (p *process) Stop() {
	p.stop.Terminate()
	<-p.ended
}

// StartGuarded starts the CLI under the server's guard, in its own process group. A server that is killed cancels
// nothing, and the guard then ends the serve, whose configuration goes with it.
func StartGuarded(path string, args ...string) (Process, error) {
	cmd, release, err := cliprocess.Command(path, args...)
	if err != nil {
		return nil, err
	}
	cliprocess.Prepare(cmd)
	// Serve prints the address it answers on. The server prints its own line, and the address is no secret.
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	if err := cmd.Start(); err != nil {
		release()
		return nil, err
	}
	ended := make(chan struct{})
	child := &process{ended: ended, stop: cliprocess.NewStop(cmd, ended), release: release}
	go func() {
		_ = cmd.Wait()
		release()
		close(ended)
	}()
	return child, nil
}
