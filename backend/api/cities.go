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

var popularCities = buildPopularCities()

func buildPopularCities() []PopCity {
	raw := []struct {
		name  string
		state string
	}{
		// Baden-Württemberg
		{name: "Stuttgart Hbf", state: "Baden-Württemberg"},
		{name: "Karlsruhe Hbf", state: "Baden-Württemberg"},
		{name: "Mannheim Hbf", state: "Baden-Württemberg"},
		{name: "Freiburg (Breisgau) Hbf", state: "Baden-Württemberg"},
		// Bayern
		{name: "München Hbf", state: "Bayern"},
		{name: "Nürnberg Hbf", state: "Bayern"},
		{name: "Augsburg Hbf", state: "Bayern"},
		{name: "Würzburg Hbf", state: "Bayern"},
		{name: "Passau Hbf", state: "Bayern"},
		// Berlin
		{name: "Berlin Hbf", state: "Berlin"},
		{name: "Berlin Südkreuz", state: "Berlin"},
		// Brandenburg
		{name: "Potsdam Hbf", state: "Brandenburg"},
		{name: "Cottbus Hbf", state: "Brandenburg"},
		// Bremen
		{name: "Bremen Hbf", state: "Bremen"},
		// Hamburg
		{name: "Hamburg Hbf", state: "Hamburg"},
		// Hessen
		{name: "Frankfurt (Main) Hbf", state: "Hessen"},
		{name: "Wiesbaden Hbf", state: "Hessen"},
		{name: "Kassel-Wilhelmshöhe", state: "Hessen"},
		// Mecklenburg-Vorpommern
		{name: "Rostock Hbf", state: "Mecklenburg-Vorpommern"},
		{name: "Schwerin Hbf", state: "Mecklenburg-Vorpommern"},
		// Niedersachsen
		{name: "Hannover Hbf", state: "Niedersachsen"},
		{name: "Braunschweig Hbf", state: "Niedersachsen"},
		{name: "Osnabrück Hbf", state: "Niedersachsen"},
		// Nordrhein-Westfalen
		{name: "Köln Hbf", state: "Nordrhein-Westfalen"},
		{name: "Düsseldorf Hbf", state: "Nordrhein-Westfalen"},
		{name: "Dortmund Hbf", state: "Nordrhein-Westfalen"},
		{name: "Essen Hbf", state: "Nordrhein-Westfalen"},
		{name: "Münster (Westf) Hbf", state: "Nordrhein-Westfalen"},
		// Rheinland-Pfalz
		{name: "Mainz Hbf", state: "Rheinland-Pfalz"},
		{name: "Koblenz Hbf", state: "Rheinland-Pfalz"},
		// Saarland
		{name: "Saarbrücken Hbf", state: "Saarland"},
		// Sachsen
		{name: "Dresden Hbf", state: "Sachsen"},
		{name: "Leipzig Hbf", state: "Sachsen"},
		// Sachsen-Anhalt
		{name: "Magdeburg Hbf", state: "Sachsen-Anhalt"},
		{name: "Halle (Saale) Hbf", state: "Sachsen-Anhalt"},
		// Schleswig-Holstein
		{name: "Kiel Hbf", state: "Schleswig-Holstein"},
		{name: "Lübeck Hbf", state: "Schleswig-Holstein"},
		// Thüringen
		{name: "Erfurt Hbf", state: "Thüringen"},
	}

	cities := make([]PopCity, len(raw))
	for i, item := range raw {
		cities[i] = PopCity{
			Name:  item.name,
			State: item.state,
			Route: slugify(item.name),
		}
	}

	slices.SortFunc(cities, func(a, b PopCity) int {
		return strings.Compare(normalizeKey(a.Name), normalizeKey(b.Name))
	})

	return cities
}

func (s *Server) getPopularCities() echo.HandlerFunc {
	return func(c *echo.Context) error {
		stateFilter := normalizeKey(c.QueryParam("state"))
		if stateFilter == "" {
			return c.JSON(http.StatusOK, popularCities)
		}

		filtered := make([]PopCity, 0)
		for _, city := range popularCities {
			if normalizeKey(city.State) == stateFilter {
				filtered = append(filtered, city)
			}
		}
		return c.JSON(http.StatusOK, filtered)
	}
}
