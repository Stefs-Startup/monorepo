package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/core"
	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/inference"
	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/ipc"
	"github.com/cmp/exp-autocomplete-mesh/daemon/internal/store"
	syncmesh "github.com/cmp/exp-autocomplete-mesh/daemon/internal/sync"
)

func main() {
	defaultDataDir := "/tmp/sovereign-autocomplete-data"
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		defaultDataDir = filepath.Join(home, ".local", "share", "sovereign-autocomplete")
	}

	var (
		socketPath     = flag.String("socket", ipc.DefaultSocketPath, "Unix domain socket path for IPC")
		dataDir        = flag.String("data-dir", defaultDataDir, "Directory for WAL and cursor persistence")
		httpAddr       = flag.String("http-addr", "127.0.0.1:9098", "HTTP P2P sync listen address")
		hubURL         = flag.String("hub-url", "", "Optional hub P2P URL for adapter pull and telemetry push")
		ollamaURL      = flag.String("ollama-url", "", "Optional Ollama base URL (e.g. http://127.0.0.1:11434)")
		ollamaModel    = flag.String("ollama-model", "", "Optional Ollama model name")
		ollamaTimeout  = flag.Duration("ollama-timeout", 600*time.Millisecond, "Strict timeout before falling back to LocalFastEngine")
		role           = flag.String("role", "desktop", "Daemon role: desktop or hub")
		syncInterval   = flag.Duration("sync-interval", 15*time.Second, "Background hub sync interval")
		adapterFile    = flag.String("adapter-file", "", "Optional path to adapter payload file to load on startup")
		adapterVersion = flag.String("adapter-version", "v1.0.1-file", "Adapter version when loading --adapter-file")
	)
	flag.Parse()

	if *role != "desktop" && *role != "hub" {
		log.Fatalf("invalid --role %q: must be desktop or hub", *role)
	}

	wal, err := store.OpenWALStore(*dataDir)
	if err != nil {
		log.Fatalf("open wal store: %v", err)
	}
	defer wal.Close()

	initialSnap := core.NewBaseSnapshot()
	if *adapterFile != "" {
		payload, err := os.ReadFile(*adapterFile)
		if err != nil {
			log.Fatalf("read --adapter-file %s: %v", *adapterFile, err)
		}
		meta := core.AdapterMeta{
			Version:     *adapterVersion,
			SHA256:      core.ComputeSHA256(payload),
			SizeBytes:   int64(len(payload)),
			CreatedAtMs: time.Now().UnixMilli(),
		}
		initialSnap, err = core.ParseAdapterSnapshot(meta, payload)
		if err != nil {
			log.Fatalf("parse --adapter-file %s: %v", *adapterFile, err)
		}
	}

	fastEngine := inference.NewLocalFastEngine(initialSnap)
	if profileStore, pErr := store.OpenProfileStore(*dataDir); pErr != nil {
		log.Printf("profile store warning: %v", pErr)
	} else {
		fastEngine.SetProfileProvider(profileStore.Get)
	}
	if deltas, _, err := wal.ReadSince(0, 2000); err != nil {
		log.Printf("wal replay warning: %v", err)
	} else if len(deltas) > 0 {
		fastEngine.ReplayWAL(deltas)
		log.Printf("replayed %d accepted deltas from WAL into active adapter", len(deltas))
	}
	var engine inference.Engine = fastEngine
	engineName := "local-fast"
	var ollamaEng *inference.OllamaEngine
	if *ollamaURL != "" && *ollamaModel != "" {
		ollamaEng = inference.NewOllamaEngine(fastEngine, *ollamaURL, *ollamaModel, *ollamaTimeout)
		engine = ollamaEng
		engineName = "ollama:" + *ollamaModel
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	if ollamaEng != nil {
		go ollamaEng.Warmup(ctx)
	}

	p2pClient := syncmesh.NewP2PClient(10 * time.Second)
	p2pServer := syncmesh.NewP2PServer(engine, wal)

	var lp syncmesh.ListenerProvider = syncmesh.TCPLoopbackListenerProvider{}
	httpLn, err := lp.Listen(ctx, *httpAddr)
	if err != nil {
		log.Fatalf("listen p2p http %s: %v", *httpAddr, err)
	}
	httpSrv := &http.Server{
		Handler:           p2pServer.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		if err := httpSrv.Serve(httpLn); err != nil && err != http.ErrServerClosed {
			log.Printf("p2p http server error: %v", err)
		}
	}()

	var ipcSrv *ipc.Server
	if *socketPath != "" {
		ipcSrv = ipc.NewServer(*socketPath, engine, wal, p2pClient, *role, engineName)
		if err := ipcSrv.Start(ctx); err != nil {
			log.Fatalf("start ipc server: %v", err)
		}
		defer ipcSrv.Close()
	}

	if *role == "desktop" && *hubURL != "" {
		go runSyncLoop(ctx, *hubURL, *syncInterval, p2pClient, engine, wal)
	}

	meta := engine.ActiveAdapter()
	log.Printf("mesh-daemon started role=%s engine=%s adapter=%s sha256=%s http=%s socket=%s data_dir=%s",
		*role, engineName, meta.Version, meta.SHA256[:12], httpLn.Addr().String(), *socketPath, *dataDir)

	<-ctx.Done()
	log.Printf("mesh-daemon shutting down...")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(shutdownCtx)
	if ipcSrv != nil {
		_ = ipcSrv.Close()
	}
	fmt.Println("mesh-daemon stopped")
}

func runSyncLoop(
	ctx context.Context,
	hubURL string,
	interval time.Duration,
	client *syncmesh.P2PClient,
	engine inference.Engine,
	wal *store.WALStore,
) {
	if interval <= 0 {
		interval = 15 * time.Second
	}
	syncOnce := func() {
		syncCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		if meta, swapped, err := client.PullAndHotSwap(syncCtx, hubURL, engine); err != nil {
			log.Printf("hub adapter sync error: %v", err)
		} else if swapped {
			log.Printf("hot-swapped adapter version=%s sha256=%s", meta.Version, meta.SHA256[:12])
		}
		if pushed, err := client.PushTelemetry(syncCtx, hubURL, wal); err != nil {
			log.Printf("hub telemetry push error: %v", err)
		} else if pushed > 0 {
			log.Printf("pushed %d redacted telemetry deltas to hub", pushed)
		}
	}

	syncOnce()
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			syncOnce()
		}
	}
}
