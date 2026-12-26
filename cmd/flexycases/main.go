// Command flexycases starts the HTTP API and the embedded frontend.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/neo4j/neo4j-go-driver/v5/neo4j"

	"flexycases/internal/api"
	"flexycases/internal/auth"
	"flexycases/internal/config"
	"flexycases/internal/render"
	"flexycases/internal/store"
	"flexycases/internal/web"
)

// version is overridden with -ldflags at build time. It is exposed by
// /api/health and returned by the UI meta endpoint when available.
var version = "dev"

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "flexycases:", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))

	driver, err := neo4j.NewDriverWithContext(cfg.Neo4jURI, neo4j.BasicAuth(cfg.Neo4jUser, cfg.Neo4jPass, ""))
	if err != nil {
		return fmt.Errorf("create neo4j driver: %w", err)
	}
	defer func() {
		closeCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := driver.Close(closeCtx); err != nil {
			logger.Warn("close neo4j driver", "error", err)
		}
	}()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	db := store.New(driver, cfg.Neo4jDB)
	if err := waitForDatabase(ctx, db, cfg.DBWait, logger); err != nil {
		return err
	}
	logger.Info("neo4j is ready", "uri", cfg.Neo4jURI, "database", cfg.Neo4jDB)

	static, err := web.Handler()
	if err != nil {
		return fmt.Errorf("initialize embedded frontend: %w", err)
	}
	authManager, err := auth.New(cfg.AuthUser, cfg.AuthPass, cfg.SessionTTL)
	if err != nil {
		return fmt.Errorf("initialize auth: %w", err)
	}
	logger.Info("authentication enabled", "username", authManager.Username(), "session_ttl", cfg.SessionTTL.String())
	renderer := render.New(db)
	apiServer := api.New(db, renderer, logger, static, version, authManager)

	httpServer := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           apiServer.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       cfg.ReadTimeout,
		WriteTimeout:      cfg.WriteTimeout,
		IdleTimeout:       120 * time.Second,
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelError),
	}

	serveErr := make(chan error, 1)
	go func() {
		logger.Info("flexycases is listening", "addr", httpServer.Addr, "version", version)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serveErr <- err
		}
		close(serveErr)
	}()

	select {
	case err := <-serveErr:
		if err != nil {
			return fmt.Errorf("http server: %w", err)
		}
		return nil
	case <-ctx.Done():
		logger.Info("shutdown requested")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(shutdownCtx); err != nil {
			return fmt.Errorf("graceful shutdown: %w", err)
		}
		return nil
	}
}

// waitForDatabase retries initialization while Neo4j starts up. Compose waits
// for a healthy Neo4j, but this retry also covers manual docker run usage.
func waitForDatabase(ctx context.Context, db *store.Store, wait time.Duration, logger *slog.Logger) error {
	deadline := time.Now().Add(wait)
	attempt := 0
	for {
		attempt++
		initCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		err := db.Init(initCtx)
		cancel()
		if err == nil {
			return nil
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("neo4j is not ready after %s: %w", wait, err)
		}
		message := err.Error()
		if len(message) > 300 {
			message = message[:300] + "…"
		}
		logger.Warn("waiting for neo4j", "attempt", attempt, "error", message)
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
}
