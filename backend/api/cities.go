package api

import (
	"net/http"
	"slices"
	"strings"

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
			{Name: "Köln Hbf", State: "Nordrhein-Westfalen", Route: "Koln-Hbf"},
			{Name: "Frankfurt(Main)Hbf", State: "Hessen", Route: "Frankfurt-Main-Hbf"},
			{Name: "Dresden Hbf", State: "Sachsen", Route: "Dresden-Hbf"},
			{Name: "Stuttgart Hbf", State: "Baden-Württemberg", Route: "Stuttgart-Hbf"},
			{Name: "Leipzig Hbf", State: "Sachsen", Route: "Leipzig-Hbf"},
			{Name: "Nürnberg Hbf", State: "Bayern", Route: "Nurnberg-Hbf"},
			{Name: "Düsseldorf Hbf", State: "Nordrhein-Westfalen", Route: "Dusseldorf-Hbf"},
			{Name: "Bremen Hbf", State: "Bremen", Route: "Bremen-Hbf"},
			{Name: "Hannover Hbf", State: "Niedersachsen", Route: "Hannover-Hbf"},
			{Name: "Dortmund Hbf", State: "Nordrhein-Westfalen", Route: "Dortmund-Hbf"},
			{Name: "Essen Hbf", State: "Nordrhein-Westfalen", Route: "Essen-Hbf"},
			{Name: "Rostock Hbf", State: "Mecklenburg-Vorpommern", Route: "Rostock-Hbf"},
		}

		slices.SortFunc(cities, func(a, b PopCity) int {
			return strings.Compare(a.Name, b.Name)
		})

		return c.JSON(http.StatusOK, cities)
	}
}
