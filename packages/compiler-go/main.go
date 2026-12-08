package main

import (
	"fmt"
	"os"
	"path/filepath"
	"time"
)

func runOnce(projectRoot, outDir string) error {
	started := time.Now()
	outFilePath := filepath.Join(projectRoot, outDir, "app.gen.ts")
	openAPIPath := filepath.Join(projectRoot, outDir, "openapi.json")
	clientPath := filepath.Join(projectRoot, outDir, "client.gen.ts")

	analysis, err := analyzeProject(projectRoot)
	if err != nil {
		return err
	}

	appGenTS, openAPIJSON, clientTS, err := emitApplicationCode(analysis, outFilePath)
	if err != nil {
		return fmt.Errorf("emit error: %w", err)
	}

	if err := os.MkdirAll(filepath.Dir(outFilePath), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(outFilePath, []byte(appGenTS), 0o644); err != nil {
		return err
	}
	if err := os.WriteFile(openAPIPath, []byte(openAPIJSON), 0o644); err != nil {
		return err
	}
	if err := os.WriteFile(clientPath, []byte(clientTS), 0o644); err != nil {
		return err
	}

	routeCount := 0
	nativeCount := 0
	for _, c := range analysis.OrderedComponents {
		routeCount += len(c.Routes)
		if c.Kind == "native" {
			nativeCount++
		}
	}

	elapsedMs := float64(time.Since(started).Microseconds()) / 1000.0
	fmt.Printf(
		"[Aether-Go] AOT build succeeded in %.2fms -> %d components (%d native WASM), %d routes.\n",
		elapsedMs, len(analysis.OrderedComponents), nativeCount, routeCount,
	)
	fmt.Printf("[Aether-Go] Emitted %s\n", outFilePath)
	fmt.Printf("[Aether-Go] Emitted %s\n", clientPath)
	fmt.Printf("[Aether-Go] Emitted %s\n", openAPIPath)
	return nil
}

func snapshotModTimes(projectRoot string) (map[string]time.Time, error) {
	files, err := collectTSFiles(projectRoot)
	if err != nil {
		return nil, err
	}
	snap := make(map[string]time.Time, len(files))
	for _, f := range files {
		if info, err := os.Stat(f); err == nil {
			snap[f] = info.ModTime()
		}
	}
	return snap, nil
}

func snapshotsEqual(a, b map[string]time.Time) bool {
	if len(a) != len(b) {
		return false
	}
	for k, va := range a {
		vb, ok := b[k]
		if !ok || !va.Equal(vb) {
			return false
		}
	}
	return true
}

func main() {
	args := os.Args[1:]
	cmd := "generate"
	if len(args) > 0 {
		cmd = args[0]
	}

	if cmd != "generate" && cmd != "dev" {
		fmt.Fprintf(os.Stderr, "Unknown command %q. Usage: aether-go <generate|dev> [--project tsconfig.json] [--out src/generated]\n", cmd)
		os.Exit(1)
	}

	projectPath := "tsconfig.json"
	outDir := "src/generated"
	for i := 1; i < len(args); i++ {
		if args[i] == "--project" && i+1 < len(args) {
			i++
			projectPath = args[i]
		} else if args[i] == "--out" && i+1 < len(args) {
			i++
			outDir = args[i]
		}
	}

	cwd, err := os.Getwd()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		os.Exit(1)
	}
	tsConfigPath := projectPath
	if !filepath.IsAbs(tsConfigPath) {
		tsConfigPath = filepath.Join(cwd, projectPath)
	}
	projectRoot := filepath.Dir(tsConfigPath)

	if err := runOnce(projectRoot, outDir); err != nil {
		fmt.Fprintf(os.Stderr, "%v\n", err)
		if cmd == "generate" {
			os.Exit(1)
		}
	}

	if cmd == "dev" {
		fmt.Println("[Aether-Go] Watching src/ for changes (Ctrl+C to stop)...")
		prev, _ := snapshotModTimes(projectRoot)
		ticker := time.NewTicker(250 * time.Millisecond)
		defer ticker.Stop()
		for range ticker.C {
			curr, err := snapshotModTimes(projectRoot)
			if err != nil {
				continue
			}
			if !snapshotsEqual(prev, curr) {
				prev = curr
				if err := runOnce(projectRoot, outDir); err != nil {
					fmt.Fprintf(os.Stderr, "%v\n", err)
				}
			}
		}
	}
}
