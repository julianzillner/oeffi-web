package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	maxUpstreamBytes = 10 << 20
	maxStationCache  = 500
	maxTripCache     = 200
	maxTripArchive   = 500
	tripCacheTTL     = 2 * time.Minute
	tripArchiveTTL   = 7 * 24 * time.Hour
	defaultUserAgent = "Oeffi-Web/1.0 (https://github.com/julianzillner/oeffi-Web)"
	defaultBaseURL   = "https://api.transitous.org"
)

type Station struct {
	Slug    string `json:"slug"`
	Name    string `json:"name"`
	ID      string `json:"id"`
	Region  string `json:"region,omitempty"`
	Country string `json:"country,omitempty"`
}

type JourneyStop struct {
	Place        string `json:"place"`
	TimeSchedule string `json:"timeSchedule,omitempty"`
	Time         string `json:"time,omitempty"`
	TimeDelayed  string `json:"timeDelayed,omitempty"`
}

type Alert struct {
	Header      string `json:"header,omitempty"`
	Description string `json:"description,omitempty"`
	URL         string `json:"url,omitempty"`
}

type TripDetails struct {
	Stops      []ViaStop `json:"stops"`
	Line       string    `json:"line,omitempty"`
	Category   string    `json:"category,omitempty"`
	Mode       string    `json:"mode,omitempty"`
	Direction  string    `json:"direction,omitempty"`
	AgencyName string    `json:"agencyName,omitempty"`
	RealTime   bool      `json:"realTime,omitempty"`
	Cancelled  bool      `json:"cancelled,omitempty"`
	OnDemand   bool      `json:"onDemand,omitempty"`
	UpdatedAt  string    `json:"updatedAt,omitempty"`
	Archived   bool      `json:"archived,omitempty"`
	Alerts     []Alert   `json:"alerts,omitempty"`
}

type ViaStop struct {
	Place             string  `json:"place"`
	Role              string  `json:"role"`
	TimeSchedule      string  `json:"timeSchedule,omitempty"`
	Time              string  `json:"time,omitempty"`
	TimeDelayed       string  `json:"timeDelayed,omitempty"`
	ArrivalSchedule   string  `json:"arrivalSchedule,omitempty"`
	Arrival           string  `json:"arrival,omitempty"`
	ArrivalDelayed    string  `json:"arrivalDelayed,omitempty"`
	DepartureSchedule string  `json:"departureSchedule,omitempty"`
	Departure         string  `json:"departure,omitempty"`
	DepartureDelayed  string  `json:"departureDelayed,omitempty"`
	Platform          string  `json:"platform,omitempty"`
	PlatformSchedule  string  `json:"platformSchedule,omitempty"`
	Cancelled         bool    `json:"cancelled,omitempty"`
	OnDemand          bool    `json:"onDemand,omitempty"`
	Alerts            []Alert `json:"alerts,omitempty"`
}

type JourneyEntry struct {
	ID               string       `json:"id"`
	TripID           string       `json:"tripId,omitempty"`
	Place            string       `json:"place,omitempty"`
	TimeSchedule     string       `json:"timeSchedule,omitempty"`
	Time             string       `json:"time,omitempty"`
	TimeDelayed      string       `json:"timeDelayed,omitempty"`
	Cancelled        bool         `json:"cancelled,omitempty"`
	RealTime         bool         `json:"realTime,omitempty"`
	OnDemand         bool         `json:"onDemand,omitempty"`
	Line             string       `json:"line"`
	Category         string       `json:"category"`
	Mode             string       `json:"mode,omitempty"`
	AgencyName       string       `json:"agencyName,omitempty"`
	Platform         string       `json:"platform,omitempty"`
	PlatformSchedule string       `json:"platformSchedule,omitempty"`
	Direction        string       `json:"direction,omitempty"`
	Alerts           []Alert      `json:"alerts,omitempty"`
	Origin           *JourneyStop `json:"origin,omitempty"`
	Destination      *JourneyStop `json:"destination,omitempty"`
	Via              []ViaStop    `json:"via,omitempty"`
}

var popularStations = []Station{
	{Slug: "berlin-hbf", Name: "Berlin Hbf", ID: "berlin-hbf", Region: "Berlin", Country: "Deutschland"},
	{Slug: "munchen-hbf", Name: "München Hbf", ID: "munchen-hbf", Region: "Bayern", Country: "Deutschland"},
	{Slug: "hamburg-hbf", Name: "Hamburg Hbf", ID: "hamburg-hbf", Region: "Hamburg", Country: "Deutschland"},
	{Slug: "passau-hbf", Name: "Passau Hbf", ID: "passau-hbf", Region: "Bayern", Country: "Deutschland"},
	{Slug: "frankfurt-main-hbf", Name: "Frankfurt (Main) Hbf", ID: "frankfurt-main-hbf", Region: "Hessen", Country: "Deutschland"},
	{Slug: "koln-hbf", Name: "Köln Hbf", ID: "koln-hbf", Region: "Nordrhein-Westfalen", Country: "Deutschland"},
	{Slug: "stuttgart-hbf", Name: "Stuttgart Hbf", ID: "stuttgart-hbf", Region: "Baden-Württemberg", Country: "Deutschland"},
	{Slug: "nurnberg-hbf", Name: "Nürnberg Hbf", ID: "nurnberg-hbf", Region: "Bayern", Country: "Deutschland"},
}

type cachedTrip struct {
	details   TripDetails
	expiresAt time.Time
}

type transitousClient struct {
	baseURL   string
	userAgent string
	client    *http.Client

	mu          sync.RWMutex
	cache       map[string]Station
	tripCache   map[string]cachedTrip
	tripArchive map[string]cachedTrip
}

func newTransitousClient(baseURL, userAgent string) *transitousClient {
	if strings.TrimSpace(baseURL) == "" {
		baseURL = defaultBaseURL
	}
	if strings.TrimSpace(userAgent) == "" {
		userAgent = defaultUserAgent
	}
	return &transitousClient{
		baseURL:     strings.TrimRight(baseURL, "/"),
		userAgent:   userAgent,
		client:      &http.Client{Timeout: 15 * time.Second},
		cache:       make(map[string]Station),
		tripCache:   make(map[string]cachedTrip),
		tripArchive: make(map[string]cachedTrip),
	}
}

func (c *transitousClient) getJSON(ctx context.Context, path string, query url.Values, out any) error {
	endpoint := c.baseURL + path
	if len(query) > 0 {
		endpoint += "?" + query.Encode()
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", c.userAgent)

	resp, err := c.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxUpstreamBytes))
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("transitous status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return json.Unmarshal(body, out)
}

type motisArea struct {
	Name       string  `json:"name"`
	AdminLevel float64 `json:"adminLevel"`
}

type motisMatch struct {
	ID         string      `json:"id"`
	Name       string      `json:"name"`
	Type       string      `json:"type"`
	Country    string      `json:"country"`
	Areas      []motisArea `json:"areas"`
	Importance float64     `json:"importance"`
	Modes      []string    `json:"modes"`
}

var countryNames = map[string]string{
	"DE": "Deutschland",
	"AT": "Österreich",
	"CH": "Schweiz",
	"FR": "Frankreich",
	"NL": "Niederlande",
	"BE": "Belgien",
	"LU": "Luxemburg",
	"CZ": "Tschechien",
	"PL": "Polen",
	"DK": "Dänemark",
	"IT": "Italien",
	"ES": "Spanien",
	"GB": "Großbritannien",
}

func extractLocation(m motisMatch) (region, country string) {
	for _, a := range m.Areas {
		name := strings.TrimSpace(a.Name)
		if name == "" {
			continue
		}
		switch int(a.AdminLevel) {
		case 2:
			if country == "" {
				country = name
			}
		case 4:
			if region == "" {
				region = name
			}
		}
	}
	if region == "" {
		for _, a := range m.Areas {
			lvl := int(a.AdminLevel)
			if (lvl == 5 || lvl == 6) && strings.TrimSpace(a.Name) != "" {
				region = strings.TrimSpace(a.Name)
				break
			}
		}
	}
	if country == "" {
		code := strings.ToUpper(strings.TrimSpace(m.Country))
		if full, ok := countryNames[code]; ok {
			country = full
		} else {
			country = code
		}
	}
	return region, country
}

func (c *transitousClient) searchStations(ctx context.Context, query string, limit int) ([]Station, error) {
	trimmed := strings.TrimSpace(query)
	if limit <= 0 {
		limit = 10
	}
	if trimmed == "" {
		if len(popularStations) > limit {
			return popularStations[:limit], nil
		}
		return popularStations, nil
	}

	searchText := strings.ReplaceAll(trimmed, "-", " ")
	params := url.Values{
		"text":     {searchText},
		"type":     {"STOP"},
		"language": {"de"},
	}

	var matches []motisMatch
	if err := c.getJSON(ctx, "/api/v1/geocode", params, &matches); err != nil {
		return nil, err
	}

	queryNorm := normalizeKey(searchText)
	queryTokens := strings.Fields(queryNorm)

	type ranked struct {
		match motisMatch
		score float64
	}
	rankedMatches := make([]ranked, 0, len(matches))
	for _, m := range matches {
		if strings.TrimSpace(m.ID) == "" || strings.TrimSpace(m.Name) == "" {
			continue
		}
		if m.Type != "" && m.Type != "STOP" {
			continue
		}
		nameNorm := normalizeKey(m.Name)
		score := m.Importance * 100
		if nameNorm == queryNorm {
			score += 2000
		} else if allTokensMatch(nameNorm, queryTokens) {
			score += 1000
		} else if strings.Contains(nameNorm, queryNorm) {
			score += 500
		}
		if strings.EqualFold(m.Country, "DE") {
			score += 300
		}
		if hasRailMode(m.Modes) {
			score += 100
		}
		rankedMatches = append(rankedMatches, ranked{match: m, score: score})
	}

	slices.SortFunc(rankedMatches, func(a, b ranked) int {
		if a.score != b.score {
			if a.score > b.score {
				return -1
			}
			return 1
		}
		return strings.Compare(a.match.Name, b.match.Name)
	})

	results := make([]Station, 0, limit)
	seen := make(map[string]struct{}, limit)
	seenSlugs := make(map[string]struct{}, limit)
	for _, rm := range rankedMatches {
		region, country := extractLocation(rm.match)
		key := normalizeKey(rm.match.Name) + "|" + normalizeKey(region) + "|" + normalizeKey(country)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		name := strings.TrimSpace(rm.match.Name)
		slug := slugify(name)
		if _, slugDup := seenSlugs[slug]; slugDup {
			extra := firstNonEmpty(region, country)
			if extra != "" {
				slug = slugify(name + " " + extra)
			}
		}
		_, slugAlreadyUsed := seenSlugs[slug]
		seenSlugs[slug] = struct{}{}
		st := Station{
			Slug:    slug,
			Name:    name,
			ID:      strings.TrimSpace(rm.match.ID),
			Region:  region,
			Country: country,
		}
		if slugAlreadyUsed {
			c.rememberStation(st)
		} else {
			c.rememberStationBySlugFirst(st)
		}
		results = append(results, st)
		if len(results) >= limit {
			break
		}
	}
	return results, nil
}

func (c *transitousClient) rememberStationBySlugFirst(st Station) {
	c.mu.Lock()
	if len(c.cache) >= maxStationCache {
		clear(c.cache)
	}
	if key := normalizeKey(st.Slug); key != "" {
		c.cache[key] = st
	}
	if key := normalizeKey(st.Name); key != "" {
		if _, exists := c.cache[key]; !exists {
			c.cache[key] = st
		}
	}
	c.mu.Unlock()
}

func (c *transitousClient) rememberStation(st Station, extraKeys ...string) {
	c.mu.Lock()
	if len(c.cache) >= maxStationCache {
		clear(c.cache)
	}
	if key := normalizeKey(st.Slug); key != "" {
		c.cache[key] = st
	}
	if key := normalizeKey(st.Name); key != "" {
		c.cache[key] = st
	}
	for _, k := range extraKeys {
		if key := normalizeKey(k); key != "" {
			c.cache[key] = st
		}
	}
	c.mu.Unlock()
}

func (c *transitousClient) lookupCachedOrPopular(raw string) (Station, bool) {
	key := normalizeKey(raw)
	if key == "" {
		return Station{}, false
	}
	c.mu.RLock()
	st, ok := c.cache[key]
	c.mu.RUnlock()
	if ok {
		return st, true
	}
	for _, p := range popularStations {
		if normalizeKey(p.Slug) == key || normalizeKey(p.Name) == key {
			return p, true
		}
	}
	return Station{}, false
}

func (c *transitousClient) resolveStation(ctx context.Context, raw string) (Station, bool, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return Station{}, false, nil
	}
	// Direkte MOTIS Stop-ID (z. B. "de-DELFI_de:09262:156:1:1").
	if strings.Contains(trimmed, "_") && strings.Contains(trimmed, ":") {
		return Station{Slug: trimmed, ID: trimmed}, true, nil
	}

	key := normalizeKey(trimmed)
	c.mu.RLock()
	cached, ok := c.cache[key]
	c.mu.RUnlock()
	if ok {
		return cached, true, nil
	}

	matches, err := c.searchStations(ctx, trimmed, 1)
	if err != nil {
		return Station{}, false, err
	}
	if len(matches) == 0 {
		return Station{}, false, nil
	}

	st := matches[0]
	c.rememberStation(st, trimmed)
	return st, true, nil
}

type motisStoptimesResponse struct {
	Place     motisPlace      `json:"place"`
	StopTimes []motisStopTime `json:"stopTimes"`
}

type motisAlert struct {
	HeaderText      string `json:"headerText"`
	DescriptionText string `json:"descriptionText"`
	URL             string `json:"url"`
}

type motisPlace struct {
	Name               string       `json:"name"`
	StopID             string       `json:"stopId"`
	Arrival            string       `json:"arrival"`
	Departure          string       `json:"departure"`
	ScheduledArrival   string       `json:"scheduledArrival"`
	ScheduledDeparture string       `json:"scheduledDeparture"`
	Track              string       `json:"track"`
	ScheduledTrack     string       `json:"scheduledTrack"`
	PickupType         string       `json:"pickupType"`
	DropOffType        string       `json:"dropOffType"`
	Cancelled          bool         `json:"cancelled"`
	Alerts             []motisAlert `json:"alerts"`
}

type motisStopTime struct {
	Place          motisPlace   `json:"place"`
	Mode           string       `json:"mode"`
	RealTime       bool         `json:"realTime"`
	Headsign       string       `json:"headsign"`
	AgencyName     string       `json:"agencyName"`
	TripFrom       *motisPlace  `json:"tripFrom"`
	TripTo         *motisPlace  `json:"tripTo"`
	TripID         string       `json:"tripId"`
	RouteShortName string       `json:"routeShortName"`
	DisplayName    string       `json:"displayName"`
	Cancelled      bool         `json:"cancelled"`
	TripCancelled  bool         `json:"tripCancelled"`
	Alerts         []motisAlert `json:"alerts"`
}

func (c *transitousClient) fetchBoard(ctx context.Context, stopID string, arriveBy bool, limit int, mode string, at time.Time, direction string) ([]JourneyEntry, string, error) {
	allowedCats := allowedCategoriesForMode(mode)
	upstreamMode := expandUpstreamMode(mode)

	fetchLimit := limit
	if limit > 0 {
		multiplier := 2
		if len(allowedCats) > 0 {
			multiplier = 4
		}
		fetchLimit = limit * multiplier
		if fetchLimit > 100 {
			fetchLimit = 100
		}
	}
	if at.IsZero() {
		at = time.Now().UTC()
	}
	dir := strings.ToUpper(strings.TrimSpace(direction))
	if dir != "EARLIER" {
		dir = "LATER"
	}
	params := url.Values{
		"stopId":    {stopID},
		"n":         {strconv.Itoa(fetchLimit)},
		"arriveBy":  {strconv.FormatBool(arriveBy)},
		"time":      {at.UTC().Format(time.RFC3339)},
		"direction": {dir},
	}
	if upstreamMode != "" {
		params.Set("mode", upstreamMode)
	}

	var resp motisStoptimesResponse
	if err := c.getJSON(ctx, "/api/v1/stoptimes", params, &resp); err != nil {
		return nil, "", err
	}

	entries := make([]JourneyEntry, 0, len(resp.StopTimes))
	for i, st := range resp.StopTimes {
		entry := mapStopTime(st, resp.Place.Name, arriveBy, i)
		if len(allowedCats) > 0 {
			if _, ok := allowedCats[entry.Category]; !ok {
				continue
			}
		}
		entries = append(entries, entry)
	}
	entries = deduplicateEntries(entries, arriveBy)
	if limit > 0 && len(entries) > limit {
		entries = entries[:limit]
	}
	return entries, strings.TrimSpace(resp.Place.Name), nil
}

// expandUpstreamMode widens SUBURBAN queries to also fetch METRO/SUBWAY because some
// German GTFS feeds (e.g. Hamburg HVV) tag S-Bahn lines as SUBWAY/METRO.
// Post-filtering via allowedCategoriesForMode ensures only the requested category is returned.
func expandUpstreamMode(rawMode string) string {
	trimmed := strings.TrimSpace(rawMode)
	if trimmed == "" {
		return ""
	}
	seen := make(map[string]struct{})
	out := make([]string, 0, 6)
	add := func(m string) {
		if _, ok := seen[m]; ok {
			return
		}
		seen[m] = struct{}{}
		out = append(out, m)
	}
	hasSuburban := false
	for _, part := range strings.Split(trimmed, ",") {
		m := strings.ToUpper(strings.TrimSpace(part))
		if m == "" {
			continue
		}
		if m == "SUBURBAN" {
			hasSuburban = true
		}
		add(m)
	}
	if hasSuburban {
		add("METRO")
		add("SUBWAY")
	}
	return strings.Join(out, ",")
}

// allowedCategoriesForMode maps a requested MOTIS mode list to the exact JourneyEntry.Category
// values that should be kept after classifyCategory runs (fixes mis-tagged S-/U-Bahn feeds).
func allowedCategoriesForMode(rawMode string) map[string]struct{} {
	trimmed := strings.TrimSpace(rawMode)
	if trimmed == "" {
		return nil
	}
	allowed := make(map[string]struct{})
	for _, part := range strings.Split(trimmed, ",") {
		switch strings.ToUpper(strings.TrimSpace(part)) {
		case "HIGHSPEED_RAIL":
			allowed["ICE"] = struct{}{}
		case "LONG_DISTANCE":
			allowed["IC"] = struct{}{}
			allowed["EC"] = struct{}{}
			allowed["ICE"] = struct{}{}
		case "NIGHT_RAIL":
			allowed["NJ"] = struct{}{}
		case "REGIONAL_RAIL":
			allowed["RE"] = struct{}{}
			allowed["RB"] = struct{}{}
		case "SUBURBAN":
			allowed["S"] = struct{}{}
		case "SUBWAY", "METRO":
			allowed["U"] = struct{}{}
		case "TRAM":
			allowed["Tram"] = struct{}{}
		case "BUS", "COACH":
			allowed["Bus"] = struct{}{}
		case "FERRY":
			allowed["Fähre"] = struct{}{}
		}
	}
	if len(allowed) == 0 {
		return nil
	}
	return allowed
}

func deduplicateEntries(entries []JourneyEntry, arriveBy bool) []JourneyEntry {
	out := make([]JourneyEntry, 0, len(entries))
	indexByKey := make(map[string]int, len(entries))
	for _, e := range entries {
		key := entryDedupKey(e, arriveBy)
		if key == "" {
			out = append(out, e)
			continue
		}
		if idx, exists := indexByKey[key]; exists {
			if entryQualityScore(e) > entryQualityScore(out[idx]) {
				out[idx] = e
			}
			continue
		}
		indexByKey[key] = len(out)
		out = append(out, e)
	}
	return out
}

func entryDedupKey(e JourneyEntry, arriveBy bool) string {
	line := strings.Join(strings.Fields(strings.ToUpper(e.Line)), "")
	sched := normalizeMinute(firstNonEmpty(e.TimeSchedule, e.Time))
	if line == "" || sched == "" {
		return ""
	}
	var endpoint string
	if arriveBy && e.Origin != nil {
		endpoint = e.Origin.Place
	} else {
		endpoint = e.Direction
		if endpoint == "" && e.Destination != nil {
			endpoint = e.Destination.Place
		}
	}
	return line + "|" + sched + "|" + normalizeKey(endpoint)
}

func normalizeMinute(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return s
	}
	return t.UTC().Format("2006-01-02T15:04")
}

func entryQualityScore(e JourneyEntry) int {
	score := 0
	if e.RealTime {
		score += 100
	}
	if e.TimeDelayed != "" {
		score += 40
	}
	if e.Cancelled {
		score += 30
	}
	if e.Platform != "" {
		score += 20
	}
	if e.PlatformSchedule != "" {
		score += 10
	}
	if len(e.Alerts) > 0 {
		score += 10
	}
	if e.Origin != nil && e.Origin.TimeSchedule != "" {
		score += 5
	}
	if e.Destination != nil && e.Destination.TimeSchedule != "" {
		score += 5
	}
	if e.TripID != "" {
		score += 3
	}
	if e.AgencyName != "" {
		score += 2
	}
	return score
}

func mapStopTime(st motisStopTime, fallbackPlace string, arriveBy bool, idx int) JourneyEntry {
	var sched, eff string
	if arriveBy {
		sched = firstNonEmpty(st.Place.ScheduledArrival, st.Place.ScheduledDeparture)
		eff = firstNonEmpty(st.Place.Arrival, st.Place.Departure)
	} else {
		sched = firstNonEmpty(st.Place.ScheduledDeparture, st.Place.ScheduledArrival)
		eff = firstNonEmpty(st.Place.Departure, st.Place.Arrival)
	}
	delayed := ""
	if st.RealTime && eff != "" && sched != "" && eff != sched {
		delayed = eff
	}

	currentPlace := firstNonEmpty(st.Place.Name, fallbackPlace)
	line := firstNonEmpty(st.DisplayName, st.RouteShortName, st.Mode)
	category := classifyCategory(st.Mode, line)

	var origin *JourneyStop
	var originVia *ViaStop
	if st.TripFrom != nil && strings.TrimSpace(st.TripFrom.Name) != "" {
		origin = mapJourneyStop(st.TripFrom, false, st.RealTime)
		v := buildViaStop(*st.TripFrom, "", "origin", false, st.RealTime)
		originVia = &v
	}

	var dest *JourneyStop
	var destVia *ViaStop
	if st.TripTo != nil && strings.TrimSpace(st.TripTo.Name) != "" {
		dest = mapJourneyStop(st.TripTo, true, st.RealTime)
		v := buildViaStop(*st.TripTo, "", "destination", true, st.RealTime)
		destVia = &v
	} else if strings.TrimSpace(st.Headsign) != "" {
		dest = &JourneyStop{Place: strings.TrimSpace(st.Headsign)}
		v := ViaStop{Place: strings.TrimSpace(st.Headsign), Role: "destination"}
		destVia = &v
	}

	direction := firstNonEmpty(st.Headsign)
	if direction == "" && dest != nil {
		direction = dest.Place
	}

	currentVia := buildViaStop(st.Place, currentPlace, "current", arriveBy, st.RealTime)
	via := buildVia(originVia, currentVia, destVia)
	id := st.TripID
	if id == "" {
		id = fmt.Sprintf("%s-%d", stopIDFallback(st.Place.StopID), idx)
	}

	platform, platformSchedule := resolvePlatform(st.Place.Track, st.Place.ScheduledTrack)
	alerts := mergeAlerts(mapAlerts(st.Alerts), mapAlerts(st.Place.Alerts))
	onDemand := detectOnDemand(st.Mode, st.Place.PickupType, st.Place.DropOffType, []string{line, st.DisplayName, st.RouteShortName}, alerts)

	return JourneyEntry{
		ID:               id,
		TripID:           st.TripID,
		Place:            currentPlace,
		TimeSchedule:     sched,
		Time:             firstNonEmpty(eff, sched),
		TimeDelayed:      delayed,
		Cancelled:        st.Cancelled || st.TripCancelled || st.Place.Cancelled,
		RealTime:         st.RealTime,
		OnDemand:         onDemand,
		Line:             line,
		Category:         category,
		Mode:             st.Mode,
		AgencyName:       strings.TrimSpace(st.AgencyName),
		Platform:         platform,
		PlatformSchedule: platformSchedule,
		Direction:        direction,
		Alerts:           alerts,
		Origin:           origin,
		Destination:      dest,
		Via:              via,
	}
}

func mapTimeFields(sched, eff string, realTime bool) (string, string, string) {
	delayed := ""
	if realTime && eff != "" && sched != "" && eff != sched {
		delayed = eff
	}
	return sched, firstNonEmpty(eff, sched), delayed
}

func mapJourneyStop(p *motisPlace, isArrival, realTime bool) *JourneyStop {
	var sched, eff string
	if isArrival {
		sched = firstNonEmpty(p.ScheduledArrival, p.ScheduledDeparture)
		eff = firstNonEmpty(p.Arrival, p.Departure)
	} else {
		sched = firstNonEmpty(p.ScheduledDeparture, p.ScheduledArrival)
		eff = firstNonEmpty(p.Departure, p.Arrival)
	}
	sched, t, delayed := mapTimeFields(sched, eff, realTime)
	return &JourneyStop{
		Place:        strings.TrimSpace(p.Name),
		TimeSchedule: sched,
		Time:         t,
		TimeDelayed:  delayed,
	}
}

func resolvePlatform(track, scheduledTrack string) (string, string) {
	actual := firstNonEmpty(track, scheduledTrack)
	sched := strings.TrimSpace(scheduledTrack)
	if sched != "" && actual != "" && sched != actual {
		return actual, sched
	}
	return actual, ""
}

func mapAlerts(raw []motisAlert) []Alert {
	if len(raw) == 0 {
		return nil
	}
	out := make([]Alert, 0, len(raw))
	for _, a := range raw {
		header := strings.TrimSpace(a.HeaderText)
		desc := strings.TrimSpace(a.DescriptionText)
		if header == "" && desc == "" {
			continue
		}
		out = append(out, Alert{
			Header:      header,
			Description: desc,
			URL:         safeHTTPURL(a.URL),
		})
	}
	return mergeAlerts(out)
}

func mergeAlerts(groups ...[]Alert) []Alert {
	var out []Alert
	seen := make(map[string]struct{})
	for _, group := range groups {
		for _, a := range group {
			key := a.Header + "|" + a.Description
			if _, dup := seen[key]; dup {
				continue
			}
			seen[key] = struct{}{}
			out = append(out, a)
		}
	}
	return out
}

var onDemandPhrases = []string{
	"rufbus", "ruf-bus", "ruftaxi", "anrufsammeltaxi", "anruf-sammeltaxi",
	"anruftaxi", "anruflinientaxi", "anruf-linientaxi", "bedarfsbus",
	"bedarfsverkehr", "bedarfshalt", "on-demand", "ondemand", "alita",
	"flexbus", "vorherige anmeldung", "telefonische anmeldung",
	"nur auf anruf", "nur nach anmeldung",
}

var onDemandLineTokens = map[string]struct{}{
	"ast":  {},
	"rbus": {},
	"alt":  {},
}

func isOnDemandType(raw string) bool {
	upper := strings.ToUpper(strings.TrimSpace(raw))
	return upper == "PHONE" || upper == "COORDINATE_WITH_DRIVER" || upper == "2" || upper == "3" ||
		strings.Contains(upper, "PHONE") || strings.Contains(upper, "DRIVER")
}

func detectOnDemand(mode, pickupType, dropOffType string, lineTexts []string, alerts []Alert) bool {
	upperMode := strings.ToUpper(strings.TrimSpace(mode))
	if upperMode == "FLEX" || upperMode == "DRT" || upperMode == "ODP" {
		return true
	}
	if isOnDemandType(pickupType) || isOnDemandType(dropOffType) {
		return true
	}
	for _, raw := range lineTexts {
		lower := strings.ToLower(strings.TrimSpace(raw))
		if lower == "" {
			continue
		}
		for _, phrase := range onDemandPhrases {
			if strings.Contains(lower, phrase) {
				return true
			}
		}
		for _, tok := range strings.FieldsFunc(lower, func(r rune) bool {
			return (r < 'a' || r > 'z') && (r < '0' || r > '9')
		}) {
			if _, ok := onDemandLineTokens[tok]; ok {
				return true
			}
		}
	}
	for _, a := range alerts {
		combined := strings.ToLower(a.Header + " " + a.Description)
		for _, phrase := range onDemandPhrases {
			if strings.Contains(combined, phrase) {
				return true
			}
		}
	}
	return false
}

func buildViaStop(p motisPlace, name, role string, preferArrival, realTime bool) ViaStop {
	place := firstNonEmpty(name, p.Name)
	s := mapJourneyStop(&p, preferArrival, realTime)
	arrSched, arrTime, arrDelayed := mapTimeFields(p.ScheduledArrival, p.Arrival, realTime)
	depSched, depTime, depDelayed := mapTimeFields(p.ScheduledDeparture, p.Departure, realTime)
	platform, platformSchedule := resolvePlatform(p.Track, p.ScheduledTrack)
	alerts := mapAlerts(p.Alerts)
	return ViaStop{
		Place:             place,
		Role:              role,
		TimeSchedule:      s.TimeSchedule,
		Time:              s.Time,
		TimeDelayed:       s.TimeDelayed,
		ArrivalSchedule:   arrSched,
		Arrival:           arrTime,
		ArrivalDelayed:    arrDelayed,
		DepartureSchedule: depSched,
		Departure:         depTime,
		DepartureDelayed:  depDelayed,
		Platform:          platform,
		PlatformSchedule:  platformSchedule,
		Cancelled:         p.Cancelled,
		OnDemand:          detectOnDemand("", p.PickupType, p.DropOffType, nil, alerts),
		Alerts:            alerts,
	}
}

func buildVia(origin *ViaStop, current ViaStop, dest *ViaStop) []ViaStop {
	var via []ViaStop
	add := func(item ViaStop) {
		p := strings.TrimSpace(item.Place)
		if p == "" {
			return
		}
		item.Place = p
		if len(via) > 0 && strings.EqualFold(via[len(via)-1].Place, p) {
			if item.Role == "current" {
				via[len(via)-1] = item
			}
			return
		}
		via = append(via, item)
	}
	if origin != nil {
		add(*origin)
	}
	add(current)
	if dest != nil {
		add(*dest)
	}
	if len(via) <= 1 {
		return nil
	}
	return via
}

type motisTripResponse struct {
	Legs []motisTripLeg `json:"legs"`
}

type motisTripLeg struct {
	Mode              string       `json:"mode"`
	RouteShortName    string       `json:"routeShortName"`
	DisplayName       string       `json:"displayName"`
	Headsign          string       `json:"headsign"`
	RealTime          bool         `json:"realTime"`
	Cancelled         bool         `json:"cancelled"`
	AgencyName        string       `json:"agencyName"`
	From              motisPlace   `json:"from"`
	To                motisPlace   `json:"to"`
	IntermediateStops []motisPlace `json:"intermediateStops"`
	Alerts            []motisAlert `json:"alerts"`
}

func (c *transitousClient) fetchTrip(ctx context.Context, tripID string, bypassCache bool) (TripDetails, error) {
	now := time.Now()
	if !bypassCache {
		c.mu.RLock()
		if entry, ok := c.tripCache[tripID]; ok && now.Before(entry.expiresAt) {
			c.mu.RUnlock()
			return entry.details, nil
		}
		c.mu.RUnlock()
	}

	params := url.Values{"tripId": {tripID}}
	var resp motisTripResponse
	if err := c.getJSON(ctx, "/api/v1/trip", params, &resp); err != nil {
		if archived, ok := c.lookupArchivedTrip(tripID, now); ok {
			return archived, nil
		}
		return TripDetails{}, err
	}
	if len(resp.Legs) == 0 {
		if archived, ok := c.lookupArchivedTrip(tripID, now); ok {
			return archived, nil
		}
		return TripDetails{Stops: []ViaStop{}, UpdatedAt: now.UTC().Format(time.RFC3339)}, nil
	}

	leg := resp.Legs[0]
	stops := make([]ViaStop, 0, len(leg.IntermediateStops)+2)
	appendStop := func(p motisPlace, role string, preferArrival bool) {
		if strings.TrimSpace(p.Name) == "" {
			return
		}
		stops = append(stops, buildViaStop(p, "", role, preferArrival, leg.RealTime))
	}

	appendStop(leg.From, "origin", false)
	for _, mid := range leg.IntermediateStops {
		appendStop(mid, "via", true)
	}
	appendStop(leg.To, "destination", true)

	line := firstNonEmpty(leg.DisplayName, leg.RouteShortName, leg.Mode)
	category := classifyCategory(leg.Mode, line)
	direction := firstNonEmpty(leg.Headsign, leg.To.Name)
	alerts := mapAlerts(leg.Alerts)
	onDemand := detectOnDemand(
		leg.Mode,
		leg.From.PickupType,
		leg.To.DropOffType,
		[]string{line, leg.DisplayName, leg.RouteShortName},
		alerts,
	)

	details := TripDetails{
		Stops:      stops,
		Line:       line,
		Category:   category,
		Mode:       strings.TrimSpace(leg.Mode),
		Direction:  direction,
		AgencyName: strings.TrimSpace(leg.AgencyName),
		RealTime:   leg.RealTime,
		Cancelled:  leg.Cancelled,
		OnDemand:   onDemand,
		UpdatedAt:  now.UTC().Format(time.RFC3339),
		Alerts:     alerts,
	}

	c.mu.Lock()
	if len(c.tripCache) >= maxTripCache {
		clear(c.tripCache)
	}
	c.tripCache[tripID] = cachedTrip{details: details, expiresAt: now.Add(tripCacheTTL)}
	if len(stops) > 0 {
		if len(c.tripArchive) >= maxTripArchive {
			for k, v := range c.tripArchive {
				if !now.Before(v.expiresAt) {
					delete(c.tripArchive, k)
				}
			}
			if len(c.tripArchive) >= maxTripArchive {
				clear(c.tripArchive)
			}
		}
		c.tripArchive[tripID] = cachedTrip{details: details, expiresAt: now.Add(tripArchiveTTL)}
	}
	c.mu.Unlock()
	return details, nil
}

func (c *transitousClient) lookupArchivedTrip(tripID string, now time.Time) (TripDetails, bool) {
	c.mu.RLock()
	entry, ok := c.tripArchive[tripID]
	c.mu.RUnlock()
	if !ok {
		return TripDetails{}, false
	}
	if !now.Before(entry.expiresAt) {
		c.mu.Lock()
		delete(c.tripArchive, tripID)
		c.mu.Unlock()
		return TripDetails{}, false
	}
	archived := entry.details
	archived.Archived = true
	archived.RealTime = false
	return archived, true
}

func classifyCategory(mode, line string) string {
	upperLine := strings.ToUpper(strings.TrimSpace(line))
	switch {
	case strings.HasPrefix(upperLine, "ICE"):
		return "ICE"
	case strings.HasPrefix(upperLine, "IC"):
		return "IC"
	case strings.HasPrefix(upperLine, "EC"):
		return "EC"
	case strings.HasPrefix(upperLine, "NJ"):
		return "NJ"
	case strings.HasPrefix(upperLine, "RE"):
		return "RE"
	case strings.HasPrefix(upperLine, "RB"):
		return "RB"
	}
	switch strings.ToUpper(mode) {
	case "HIGHSPEED_RAIL":
		return "ICE"
	case "LONG_DISTANCE":
		return "IC"
	case "NIGHT_RAIL":
		return "NJ"
	case "SUBURBAN":
		if isLinePrefixWithDigit(upperLine, "U") {
			return "U"
		}
		return "S"
	case "SUBWAY", "METRO":
		if isLinePrefixWithDigit(upperLine, "S") {
			return "S"
		}
		return "U"
	case "TRAM":
		return "Tram"
	case "BUS", "COACH":
		return "Bus"
	case "FERRY":
		return "Fähre"
	case "REGIONAL_RAIL":
		if isLinePrefixWithDigit(upperLine, "S") {
			return "S"
		}
		if isLinePrefixWithDigit(upperLine, "U") {
			return "U"
		}
		return "RE"
	default:
		return firstNonEmpty(mode, line)
	}
}

// isLinePrefixWithDigit matches lines like "S1", "S 3", "U4" while rejecting "SEV", "SB 1", etc.
func isLinePrefixWithDigit(upperLine, prefix string) bool {
	if !strings.HasPrefix(upperLine, prefix) {
		return false
	}
	rest := strings.TrimSpace(strings.TrimPrefix(upperLine, prefix))
	return len(rest) > 0 && rest[0] >= '0' && rest[0] <= '9'
}

func hasRailMode(modes []string) bool {
	for _, m := range modes {
		switch strings.ToUpper(m) {
		case "HIGHSPEED_RAIL", "LONG_DISTANCE", "NIGHT_RAIL", "REGIONAL_RAIL", "SUBURBAN":
			return true
		}
	}
	return false
}

var keyReplacer = strings.NewReplacer(
	"ä", "a", "ö", "o", "ü", "u", "ß", "ss",
	"-", " ", "–", " ", "(", " ", ")", " ", "/", " ", ".", " ", ",", " ",
	"hauptbahnhof", "hbf", "bahnhof", "bf",
)

func allTokensMatch(haystack string, tokens []string) bool {
	for _, tok := range tokens {
		if !strings.Contains(haystack, tok) {
			return false
		}
	}
	return len(tokens) > 0
}

func normalizeKey(raw string) string {
	s := keyReplacer.Replace(strings.ToLower(strings.TrimSpace(raw)))
	return strings.Join(strings.Fields(s), " ")
}

func slugify(name string) string {
	return strings.ReplaceAll(normalizeKey(name), " ", "-")
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if s := strings.TrimSpace(v); s != "" {
			return s
		}
	}
	return ""
}

func stopIDFallback(id string) string {
	if id != "" {
		return id
	}
	return "stop"
}
