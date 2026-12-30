package api

import (
	_ "embed"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"

	"github.com/labstack/echo/v5"
	"github.com/labstack/echo/v5/middleware"
)

const (
	defaultStation      = "Berlin Hbf"
	defaultLimit        = 15
	defaultStationLimit = 10
)

//go:embed openapi.yaml
var openAPISpec []byte

const swaggerUIHTML = `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Oeffi-Web API – Swagger UI</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({ url: '/openapi.yaml', dom_id: '#swagger-ui' });
  </script>
</body>
</html>
`

type Config struct {
	FrontendDir  string
	BaseURL      string
	UserAgent    string
	SiteOwner    string
	ImpressumURL string
}

type SiteInfo struct {
	Owner        string `json:"owner,omitempty"`
	ImpressumURL string `json:"impressumUrl,omitempty"`
}

type Server struct {
	Echo       *echo.Echo
	transitous *transitousClient
	siteInfo   SiteInfo
}

func NewServer(cfg Config) *Server {
	s := &Server{
		transitous: newTransitousClient(cfg.BaseURL, cfg.UserAgent),
		siteInfo: SiteInfo{
			Owner:        strings.TrimSpace(cfg.SiteOwner),
			ImpressumURL: safeHTTPURL(cfg.ImpressumURL),
		},
	}

	e := echo.New()
	e.Use(middleware.RequestLogger())
	e.Use(middleware.Recover())

	e.GET("/openapi.yaml", func(c *echo.Context) error {
		return c.Blob(http.StatusOK, "application/yaml; charset=utf-8", openAPISpec)
	})
	e.GET("/swagger", func(c *echo.Context) error {
		return c.HTML(http.StatusOK, swaggerUIHTML)
	})
	e.GET("/swagger/", func(c *echo.Context) error {
		return c.Redirect(http.StatusTemporaryRedirect, "/swagger")
	})

	api := e.Group("/api")
	api.GET("/health", func(c *echo.Context) error {
		return c.JSON(http.StatusOK, map[string]string{"status": "ok"})
	})
	api.GET("/site-info", func(c *echo.Context) error {
		return c.JSON(http.StatusOK, s.siteInfo)
	})
	api.GET("/popular-cities", s.getPopularCities())
	api.GET("/stations", s.handleStations)
	api.GET("/arrivals", s.handleBoardGet(true))
	api.GET("/arrivals/:station", s.handleBoardByPath(true))
	api.GET("/departures", s.handleBoardGet(false))
	api.GET("/departures/:station", s.handleBoardByPath(false))
	api.GET("/trip", s.handleTrip)
	api.GET("/plan", s.handlePlan)

	// Kurzaufruf GET /:station fuer curl/API (Browser bekommt die Angular-App).
	e.Use(func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			p := c.Request().URL.Path
			if c.Request().Method == http.MethodGet &&
				!strings.Contains(c.Request().Header.Get("Accept"), "text/html") &&
				strings.HasPrefix(p, "/") {
				slug := strings.TrimPrefix(p, "/")
				if slug != "" && !strings.Contains(slug, "/") {
					if _, ok := s.transitous.lookupCachedOrPopular(slug); ok {
						return s.serveBoard(c, true, slug)
					}
				}
			}
			return next(c)
		}
	})

	// Statisches Angular-Frontend + SPA-Fallback.
	staticMW := middleware.StaticWithConfig(middleware.StaticConfig{
		Filesystem: os.DirFS(cfg.FrontendDir),
		Root:       ".",
		Index:      "index.html",
		HTML5:      true,
		Skipper: func(c *echo.Context) bool {
			p := c.Request().URL.Path
			return p == "/api" || strings.HasPrefix(p, "/api/") ||
				p == "/openapi.yaml" ||
				p == "/swagger" || strings.HasPrefix(p, "/swagger/")
		},
	})
	e.Use(func(next echo.HandlerFunc) echo.HandlerFunc {
		run := staticMW(next)
		return func(c *echo.Context) error {
			err := run(c)
			if errors.Is(err, fs.ErrNotExist) {
				return echo.NewHTTPError(http.StatusServiceUnavailable, "Frontend-Build nicht gefunden.")
			}
			return err
		}
	})

	s.Echo = e
	return s
}

func (s *Server) handleStations(c *echo.Context) error {
	results, err := s.transitous.searchStations(c.Request().Context(), c.QueryParam("q"), defaultStationLimit)
	if err != nil {
		c.Echo().Logger.Error("Station search failed", "error", err)
		return c.JSON(http.StatusBadGateway, errJSON("Bahnhofssuche ist aktuell nicht erreichbar."))
	}
	return c.JSON(http.StatusOK, map[string]any{"stations": results})
}

func (s *Server) handleBoardGet(arriveBy bool) echo.HandlerFunc {
	return func(c *echo.Context) error {
		station := strings.TrimSpace(c.QueryParam("station"))
		if station == "" {
			station = strings.TrimSpace(c.QueryParam("stopId"))
		}
		if station == "" {
			station = defaultStation
		}
		return s.serveBoard(c, arriveBy, station)
	}
}

func (s *Server) handleBoardByPath(arriveBy bool) echo.HandlerFunc {
	return func(c *echo.Context) error {
		return s.serveBoard(c, arriveBy, c.Param("station"))
	}
}

func (s *Server) serveBoard(c *echo.Context, arriveBy bool, rawStation string) error {
	limit, err := parsePositiveInt(c.QueryParam("limit"), defaultLimit)
	if err != nil {
		return c.JSON(http.StatusBadRequest, errJSON("Ungueltiger Parameter 'limit'."))
	}

	at, err := parsePlanTime(c.QueryParam("time"))
	if err != nil {
		return c.JSON(http.StatusBadRequest, errJSON("Ungültiger Parameter 'time' (erwartet ISO-8601 / RFC3339)."))
	}

	direction := strings.ToUpper(strings.TrimSpace(c.QueryParam("direction")))
	if direction != "" && direction != "LATER" && direction != "EARLIER" {
		return c.JSON(http.StatusBadRequest, errJSON("Ungültiger Parameter 'direction' (LATER oder EARLIER)."))
	}

	st, found, err := s.transitous.resolveStation(c.Request().Context(), rawStation)
	if err != nil {
		c.Echo().Logger.Error("Station resolution failed", "error", err, "station", rawStation)
		return c.JSON(http.StatusBadGateway, errJSON("Transitous API ist aktuell nicht erreichbar."))
	}
	if !found {
		return c.JSON(http.StatusNotFound, errJSON(fmt.Sprintf("Bahnhof '%s' nicht gefunden.", strings.TrimSpace(rawStation))))
	}

	mode := strings.TrimSpace(c.QueryParam("mode"))
	entries, resolvedPlace, err := s.transitous.fetchBoard(c.Request().Context(), st.ID, arriveBy, limit, mode, at, direction)
	if err != nil {
		c.Echo().Logger.Error("Transitous stoptimes request failed", "error", err, "stopId", st.ID)
		return c.JSON(http.StatusBadGateway, errJSON("Transitous API ist aktuell nicht erreichbar."))
	}

	name := st.Name
	if name == "" {
		name = resolvedPlace
	}
	c.Response().Header().Set("X-Resolved-Stop-Id", st.ID)
	if name != "" {
		c.Response().Header().Set("X-Resolved-Name", url.PathEscape(name))
	}
	c.Response().Header().Set("Access-Control-Expose-Headers", "X-Resolved-Stop-Id, X-Resolved-Name")

	if arriveBy {
		return c.JSON(http.StatusOK, map[string]any{"arrivals": entries})
	}
	return c.JSON(http.StatusOK, map[string]any{"departures": entries})
}

func (s *Server) handleTrip(c *echo.Context) error {
	tripID := strings.TrimSpace(c.QueryParam("tripId"))
	if tripID == "" {
		return c.JSON(http.StatusBadRequest, errJSON("Pflichtparameter 'tripId' fehlt."))
	}
	refresh := strings.EqualFold(strings.TrimSpace(c.QueryParam("refresh")), "true")
	details, err := s.transitous.fetchTrip(c.Request().Context(), tripID, refresh)
	if err != nil {
		c.Echo().Logger.Error("Transitous trip request failed", "error", err, "tripId", tripID)
		return c.JSON(http.StatusBadGateway, errJSON("Fahrtverlauf ist aktuell nicht erreichbar."))
	}
	return c.JSON(http.StatusOK, details)
}

func errJSON(msg string) map[string]string {
	return map[string]string{"error": msg}
}

func safeHTTPURL(raw string) string {
	u := strings.TrimSpace(raw)
	if strings.HasPrefix(u, "https://") || strings.HasPrefix(u, "http://") {
		return u
	}
	return ""
}

func parsePositiveInt(raw string, fallback int) (int, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return fallback, nil
	}
	n, err := strconv.Atoi(trimmed)
	if err != nil || n <= 0 {
		return 0, fmt.Errorf("invalid limit: %q", raw)
	}
	if n > 100 {
		return 100, nil
	}
	return n, nil
}
