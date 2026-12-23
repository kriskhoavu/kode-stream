package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"strings"

	"kode-stream/internal/chat/chattools"
	"kode-stream/internal/cliprocess"
	"kode-stream/internal/common/environ"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/profiles"
	"kode-stream/internal/server"
	"kode-stream/internal/system"
	"kode-stream/internal/workspace/hosted"
	"kode-stream/internal/workspace/settingsfile"
)

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}

	switch os.Args[1] {
	case "serve":
		fs := flag.NewFlagSet("serve", flag.ExitOnError)
		port := fs.Int("port", 0, "localhost port, defaults to 4317 or KS_PORT")
		if err := fs.Parse(os.Args[2:]); err != nil {
			log.Fatal(err)
		}
		// Every CLI and check that the server starts ends with it.
		if executable, err := os.Executable(); err == nil {
			cliprocess.UseGuard(executable)
		}
		server, err := server.NewServer(*port)
		if err != nil {
			log.Fatal(err)
		}
		if err := server.Serve(); err != nil {
			log.Fatal(err)
		}
	case "doctor":
		if err := runDoctor(os.Args[2:]); err != nil {
			log.Fatal(err)
		}
	case "workspaces":
		if err := runWorkspaces(os.Args[2:], os.Stdout); err != nil {
			log.Fatal(err)
		}
	case chattools.Command:
		// Standard output carries the protocol, so nothing else may write to it.
		if err := runChatTools(os.Stdin, os.Stdout); err != nil {
			log.Fatal(err)
		}
	case cliprocess.GuardCommand:
		os.Exit(cliprocess.RunGuard(os.Args[2:]))
	default:
		usage()
		os.Exit(2)
	}
}

func runChatTools(in io.Reader, out io.Writer) error {
	tools, err := chattools.New(environ.Get(chattools.EnvURL), environ.Get(chattools.EnvToken))
	if err != nil {
		return err
	}
	return tools.Serve(context.Background(), in, out)
}

// runWorkspaces checks a workspaces file before a deployment mounts it. With --providers it also checks the profile of
// each role against the providers file. KS_ENGINES, which the image sets, names the engines a role may run on. It contacts
// no remote and opens no database.
func runWorkspaces(args []string, out io.Writer) error {
	usage := errors.New("workspaces command is required: check <file> [--providers <file>]")
	if len(args) < 2 || args[0] != "check" || strings.TrimSpace(args[1]) == "" || strings.HasPrefix(args[1], "-") {
		return usage
	}
	providersPath := ""
	switch rest := args[2:]; {
	case len(rest) == 0:
	case len(rest) == 2 && rest[0] == "--providers" && strings.TrimSpace(rest[1]) != "":
		providersPath = rest[1]
	default:
		return usage
	}
	file, err := hosted.Check(args[1])
	if err != nil {
		return err
	}
	held, err := settingsfile.HeldEngines(environ.Get)
	if err != nil {
		return err
	}
	catalog, err := profiles.Load(settingsfile.Engines)
	if err != nil {
		return err
	}
	if err := hosted.CheckEngines(file, catalog, held); err != nil {
		return err
	}
	var roles map[string]map[domain.Role]string
	if providersPath != "" {
		providers, err := profiles.LoadProviders(providersPath, catalog)
		if err != nil {
			return err
		}
		if roles, err = hosted.RoleProfiles(file, profiles.NewSet(catalog, providers, "")); err != nil {
			return err
		}
	}
	for _, workspace := range file.Workspaces {
		fmt.Fprintln(out, workspace.Summary())
		if workspaceRoles, ok := roles[workspace.ID]; ok {
			fmt.Fprintln(out, hosted.ProfilesLine(workspace.ID, workspaceRoles))
		}
	}
	return nil
}

func runDoctor(args []string) error {
	fs := flag.NewFlagSet("doctor", flag.ContinueOnError)
	provider := fs.String("provider", "", "target provider: github or bitbucket")
	format := fs.String("format", "text", "output format: text or json")
	repo := fs.String("repo", "", "repository path or remote URL")
	strict := fs.Bool("strict", false, "treat warnings as non-zero exit")
	port := fs.Int("port", 0, "optional localhost port check")
	if err := fs.Parse(args); err != nil {
		os.Exit(2)
	}

	fmtValue := strings.ToLower(strings.TrimSpace(*format))
	if fmtValue != "text" && fmtValue != "json" {
		return fmt.Errorf("unsupported --format %q (expected text or json)", *format)
	}

	svc := system.NewDoctorService()
	result := svc.Run(system.Options{
		Provider: strings.TrimSpace(*provider),
		Repo:     strings.TrimSpace(*repo),
		Port:     *port,
		Strict:   *strict,
	})

	if fmtValue == "json" {
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		if err := enc.Encode(result); err != nil {
			return err
		}
	} else {
		fmt.Fprintln(os.Stdout, "kode-stream doctor")
		fmt.Fprintln(os.Stdout, "")
		for _, check := range result.Checks {
			status := strings.ToUpper(string(check.Status))
			fmt.Fprintf(os.Stdout, "%s %-20s %s\n", status, check.ID, check.Message)
			for _, item := range check.Remediation {
				fmt.Fprintf(os.Stdout, "  fix: %s\n", item)
			}
		}
		fmt.Fprintln(os.Stdout, "")
		fmt.Fprintf(os.Stdout, "Result: %d passed, %d failed, %d warnings\n", result.Summary.Passed, result.Summary.Failed, result.Summary.Warnings)
	}

	os.Exit(result.ExitCode(*strict))
	return nil
}

func usage() {
	fmt.Fprintln(os.Stderr, "Usage:")
	fmt.Fprintln(os.Stderr, "  kode-stream serve [-port 4317]")
	fmt.Fprintln(os.Stderr, "  kode-stream doctor [--provider github|bitbucket] [--repo <path-or-url>] [--format text|json] [--strict] [--port <n>]")
	fmt.Fprintln(os.Stderr, "  kode-stream workspaces check <workspaces.yaml> [--providers <providers.yaml>]")
	fmt.Fprintln(os.Stderr, "  kode-stream chat-tools (a chat's engine starts it for one turn)")
	fmt.Fprintln(os.Stderr, "  kode-stream guard (the server starts it around a chat's engine)")
}
