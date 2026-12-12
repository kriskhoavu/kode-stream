//go:build linux

package system

import (
	"os"
	"os/exec"
	"strconv"
	"strings"
	"testing"
)

// The parent re-runs this test binary as a child that hides itself, then asks a grandchild to read it.
func TestAChildCannotReadAHiddenProcess(t *testing.T) {
	if os.Getenv("KODE_STREAM_TEST_HIDE") == "1" {
		if err := HideProcessMemory(); err != nil {
			t.Fatal(err)
		}
		out, _ := exec.Command("sh", "-c", "cat /proc/"+strconv.Itoa(os.Getpid())+"/environ 2>&1").CombinedOutput()
		if strings.Contains(string(out), "hidden-fixture-value") {
			t.Fatalf("a child read the hidden process's environment")
		}
		return
	}
	if os.Geteuid() == 0 {
		t.Skip("root reads every process")
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestAChildCannotReadAHiddenProcess$")
	cmd.Env = append(os.Environ(), "KODE_STREAM_TEST_HIDE=1", "KODE_STREAM_TEST_SECRET=hidden-fixture-value")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
}
