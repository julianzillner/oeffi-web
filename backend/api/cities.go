package api

import (
	"net/http"

	"github.com/labstack/echo/v5"
)

type PopCity struct {
	Name  string `json:"name"`
	State string `json:"state"`
	Route string `json:"route"`
}

func (s *Server) getPopularCities() echo.HandlerFunc {
	return func(c *echo.Context) error {
		cities := []PopCity{
			{Name: "Berlin Hbf", State: "Berlin", Route: "Berlin-Hbf"},
			{Name: "München Hbf", State: "Bayern", Route: "Munchen-Hbf"},
			{Name: "Hamburg Hbf", State: "Hamburg", Route: "Hamburg-Hbf"},
			{Name: "Passau Hbf", State: "Bayern", Route: "Passau-Hbf"},
		}

		return c.JSON(http.StatusOK, cities)
	}
}
