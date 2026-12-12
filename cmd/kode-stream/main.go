package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"kode-stream/internal/common/environ"
	"log"
	"os"
	"strings"

	appgit "kode-stream/internal/git"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/profiles"
	"kode-stream/internal/server"
	"kode-stream/internal/storage"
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
		port := fs.Int("port", 0, "localhost port, defaults to 4317 or KODE_STREAM_PORT")
		if err := fs.Parse(os.Args[2:]); err != nil {
			log.Fatal(err)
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
	case "storage":
		if err := runStorage(os.Args[2:]); err != nil {
			log.Fatal(err)
		}
	case "workspaces":
		if err := runWorkspaces(os.Args[2:], os.Stdout); err != nil {
			log.Fatal(err)
		}
	default:
		usage()
		os.Exit(2)
	}
}

// runWorkspaces checks a workspaces file before a deployment mounts it. With --providers it also checks the profile of
// each role against the providers file. It contacts no remote and opens no database.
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
	var roles map[string]map[domain.Role]string
	if providersPath != "" {
		catalog, err := profiles.Load(settingsfile.Engines)
		if err != nil {
			return err
		}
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

func runStorage(args []string) error {
	if len(args) == 0 || args[0] != "repair-legacy-items" {
		return errors.New("storage command is required: repair-legacy-items")
	}
	fs := flag.NewFlagSet("storage repair-legacy-items", flag.ContinueOnError)
	confirm := fs.Bool("confirm", false, "confirm replacement of the SQL item snapshot from the legacy file")
	source := fs.String("source", "", "legacy item-index.yaml path (defaults to the active data directory)")
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	if !*confirm {
		return errors.New("repair-legacy-items requires --confirm")
	}
	paths, err := system.ResolvePaths()
	if err != nil {
		return err
	}
	runtimeConfig, err := system.ResolveRuntimeConfig()
	if err != nil {
		return err
	}
	state, err := storage.OpenAppOwnedState(paths, runtimeConfig, appgit.New(), environ.Get)
	if err != nil {
		return err
	}
	if state.SQLStore == nil {
		return errors.New("repair-legacy-items requires an active SQL storage backend")
	}
	defer state.SQLStore.Close()
	path := strings.TrimSpace(*source)
	if path == "" {
		path = paths.PlanIndexFile
	}
	if err := storage.RepairLegacyItemImport(path, state); err != nil {
		return err
	}
	fmt.Fprintf(os.Stdout, "Repaired legacy item import from %s\n", path)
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
	fmt.Fprintln(os.Stderr, "  kode-stream storage repair-legacy-items --confirm [--source <item-index.yaml>]")
	fmt.Fprintln(os.Stderr, "  kode-stream workspaces check <workspaces.yaml> [--providers <providers.yaml>]")
}
