package server

import (
	"io"
	"net"
	"net/http"
	"os"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
)

// A page that is open while the server stops must lose its connection, never read an answer from a closed store.
func TestAStoppingServerEndsItsConnectionsBeforeItClosesTheStore(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	url := "http://" + listener.Addr().String()
	streaming := make(chan struct{})
	gone := make(chan struct{})
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		w.(http.Flusher).Flush()
		close(streaming)
		<-r.Context().Done()
		close(gone)
	})
	stopping := make(chan os.Signal, 1)
	var closed atomic.Bool
	served := make(chan error, 1)
	go func() {
		served <- serveUntil(&http.Server{Handler: handler}, listener, stopping, func() error {
			if conn, err := net.DialTimeout("tcp", listener.Addr().String(), time.Second); err == nil {
				_ = conn.Close()
				t.Error("the server still takes connections while its store closes")
			}
			select {
			case <-gone:
			case <-time.After(5 * time.Second):
				t.Error("an open stream did not end before the store closed")
			}
			closed.Store(true)
			return nil
		})
	}()
	response, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	<-streaming
	stopping <- syscall.SIGTERM
	if _, err := io.ReadAll(response.Body); err == nil {
		t.Error("the open stream ended as if it were complete")
	}
	select {
	case err := <-served:
		if err != nil || !closed.Load() {
			t.Fatalf("Serve returned %v, and the store was closed: %t", err, closed.Load())
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the server did not stop")
	}
}
