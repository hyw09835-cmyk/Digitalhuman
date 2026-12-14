package config

import (
	"os"
	"strconv"
)

type Config struct {
	Addr       string
	DSN        string // GORM DSN; default sqlite
	JWTSecret  string
	CORSOrigin string
	BridgeURL  string // Python live bridge, e.g. http://127.0.0.1:8795
	StageURL   string // Public stage URL shown to frontend (same-origin via proxy)
}

func Load() Config {
	bridge := getenv("CONSOLE_BRIDGE_URL", "http://127.0.0.1:8795")
	stage := getenv("CONSOLE_STAGE_URL", "")
	if stage == "" {
		// Prefer same-origin stage through this console proxy
		stage = "/stage"
	}
	return Config{
		Addr:       getenv("CONSOLE_ADDR", ":8080"),
		DSN:        getenv("CONSOLE_DSN", "file:data/console.db?cache=shared&_pragma=foreign_keys(1)"),
		JWTSecret:  getenv("CONSOLE_JWT_SECRET", "xiaoyu-console-dev-secret-change-me"),
		CORSOrigin: getenv("CONSOLE_CORS_ORIGIN", "*"),
		BridgeURL:  bridge,
		StageURL:   stage,
	}
}

func getenv(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func EnvInt(k string, def int) int {
	v := os.Getenv(k)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return def
	}
	return n
}
