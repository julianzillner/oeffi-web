package main

import (
	"context"
	"errors"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/labstack/echo/v5"

	"oeffi-web/backend/api"
)

func main() {
	port := envOr("PORT", "8080")
	cfg := api.Config{
		FrontendDir:  envOr("FRONTEND_DIR", "../frontend/dist/frontend/browser"),
		BaseURL:      envOr("TRANSITOUS_BASE_URL", "https://api.transitous.org"),
		UserAgent:    envOr("TRANSITOUS_USER_AGENT", "Oeffi-Web/1.0 (https://github.com/julianzillner/oeffi-Web)"),
		SiteOwner:    strings.TrimSpace(os.Getenv("SITE_OWNER")),
		ImpressumURL: strings.TrimSpace(os.Getenv("IMPRESSUM_URL")),
	}

	srv := api.NewServer(cfg)

	if _, err := os.Stat(filepath.Join(cfg.FrontendDir, "index.html")); err != nil {
		srv.Echo.Logger.Warn("Frontend-Build nicht gefunden", "dir", cfg.FrontendDir)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	sc := echo.StartConfig{Address: ":" + port, GracefulTimeout: 10 * time.Second}
	if err := sc.Start(ctx, srv.Echo); err != nil && !errors.Is(err, http.ErrServerClosed) {
		srv.Echo.Logger.Error("Server-Start fehlgeschlagen", "error", err)
		os.Exit(1)
	}
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}
