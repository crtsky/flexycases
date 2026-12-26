// Package config reads runtime configuration from the environment.
package config

import (
	"fmt"
	"os"
	"strconv"
	"time"
)

// Config is the immutable runtime configuration of the flexycases server.
type Config struct {
	Port         string
	Neo4jURI     string
	Neo4jUser    string
	Neo4jPass    string
	Neo4jDB      string
	DBWait       time.Duration
	ReadTimeout  time.Duration
	WriteTimeout time.Duration
	AuthUser     string
	AuthPass     string
	SessionTTL   time.Duration
}

// Load reads environment variables and applies development-friendly defaults.
// Docker Compose provides the same defaults for local use; production
// deployments should override the Neo4j password.
func Load() (Config, error) {
	cfg := Config{
		Port:         env("PORT", "8080"),
		Neo4jURI:     env("NEO4J_URI", "bolt://localhost:7687"),
		Neo4jUser:    env("NEO4J_USER", "neo4j"),
		Neo4jPass:    env("NEO4J_PASSWORD", "flexycases-dev"),
		Neo4jDB:      env("NEO4J_DATABASE", "neo4j"),
		DBWait:       90 * time.Second,
		ReadTimeout:  30 * time.Second,
		WriteTimeout: 60 * time.Second,
		AuthUser:     os.Getenv("AUTH_USERNAME"),
		AuthPass:     os.Getenv("AUTH_PASSWORD"),
		SessionTTL:   7 * 24 * time.Hour,
	}
	if raw := os.Getenv("DB_WAIT_TIMEOUT"); raw != "" {
		d, err := time.ParseDuration(raw)
		if err != nil {
			return Config{}, fmt.Errorf("DB_WAIT_TIMEOUT: %w", err)
		}
		cfg.DBWait = d
	}
	if cfg.Neo4jPass == "" {
		return Config{}, fmt.Errorf("NEO4J_PASSWORD must not be empty")
	}
	if cfg.AuthUser == "" {
		return Config{}, fmt.Errorf("AUTH_USERNAME must be set")
	}
	if cfg.AuthPass == "" {
		return Config{}, fmt.Errorf("AUTH_PASSWORD must be set")
	}
	if raw := os.Getenv("AUTH_SESSION_TTL_HOURS"); raw != "" {
		hours, err := strconv.Atoi(raw)
		if err != nil || hours <= 0 || hours > 24*365 {
			return Config{}, fmt.Errorf("AUTH_SESSION_TTL_HOURS must be a positive number of hours")
		}
		cfg.SessionTTL = time.Duration(hours) * time.Hour
	}
	return cfg, nil
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
