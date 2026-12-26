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
	maxUpstreamBytes  = 10 << 20
	maxStationCache   = 500
	maxTripCache      = 200
	tripCacheTTL      = 2 * time.Minute
	defaultUserAgent  = "Oeffi-Web/1.0 (https://github.com/julianzillner/Oeffi-Web)"
	defaultBaseURL    = "https://api.transitous.org"
)

type Station struct {
	Slug string `json:"slug"`
	Name string `json:"name"`
	ID   string `json:"id"`
}

type JourneyStop struct {
	Place        string `json:"place"`
	TimeSchedule string `json:"timeSchedule,omitempty"`
	Time         string `json:"time,omitempty"`
	TimeDelayed  string `json:"timeDelayed,omitempty"`
}

type ViaStop struct {
	Place        string `json:"place"`
	Role         string `json:"role"`
	TimeSchedule string `json:"timeSchedule,omitempty"`
	Time         string `json:"time,omitempty"`
	TimeDelayed  string `json:"timeDelayed,omitempty"`
}

type JourneyEntry struct {
	ID           string       `json:"id"`
	TripID       string       `json:"tripId,omitempty"`
	Place        string       `json:"place,omitempty"`
	TimeSchedule string       `json:"timeSchedule,omitempty"`
	Time         string       `json:"time,omitempty"`
	TimeDelayed  string       `json:"timeDelayed,omitempty"`
	Cancelled    bool         `json:"cancelled,omitempty"`
	RealTime     bool         `json:"realTime,omitempty"`
	Line         string       `json:"line"`
	Category     string       `json:"category"`
	Mode         string       `json:"mode,omitempty"`
	Platform     string       `json:"platform,omitempty"`
	Direction    string       `json:"direction,omitempty"`
	Origin       *JourneyStop `json:"origin,omitempty"`
	Destination  *JourneyStop `json:"destination,omitempty"`
	Via          []ViaStop    `json:"via,omitempty"`
}

var popularStations = []Station{
	{Slug: "berlin-hbf", Name: "Berlin Hbf", ID: "berlin-hbf"},
	{Slug: "munchen-hbf", Name: "München Hbf", ID: "munchen-hbf"},
	{Slug: "hamburg-hbf", Name: "Hamburg Hbf", ID: "hamburg-hbf"},
	{Slug: "passau-hbf", Name: "Passau Hbf", ID: "passau-hbf"},
	{Slug: "frankfurt-main-hbf", Name: "Frankfurt (Main) Hbf", ID: "frankfurt-main-hbf"},
	{Slug: "koln-hbf", Name: "Köln Hbf", ID: "koln-hbf"},
	{Slug: "stuttgart-hbf", Name: "Stuttgart Hbf", ID: "stuttgart-hbf"},
	{Slug: "nurnberg-hbf", Name: "Nürnberg Hbf", ID: "nurnberg-hbf"},
}

type cachedTrip struct {
	stops     []ViaStop
	expiresAt time.Time
}

type transitousClient struct {
	baseURL   string
	userAgent string
	client    *http.Client

	mu        sync.RWMutex
	cache     map[string]Station
	tripCache map[string]cachedTrip
}

func newTransitousClient(baseURL, userAgent string) *transitousClient {
	if strings.TrimSpace(baseURL) == "" {
		baseURL = defaultBaseURL
	}
	if strings.TrimSpace(userAgent) == "" {
		userAgent = defaultUserAgent
	}
	return &transitousClient{
		baseURL:   strings.TrimRight(baseURL, "/"),
		userAgent: userAgent,
		client:    &http.Client{Timeout: 10 * time.Second},
		cache:     make(map[string]Station),
		tripCache: make(map[string]cachedTrip),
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

type motisMatch struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Type       string   `json:"type"`
	Country    string   `json:"country"`
	Importance float64  `json:"importance"`
	Modes      []string `json:"modes"`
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
	for _, rm := range rankedMatches {
		key := normalizeKey(rm.match.Name)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		st := Station{
			Slug: slugify(rm.match.Name),
			Name: strings.TrimSpace(rm.match.Name),
			ID:   strings.TrimSpace(rm.match.ID),
		}
		c.rememberStation(st)
		results = append(results, st)
		if len(results) >= limit {
			break
		}
	}
	return results, nil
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

type motisPlace struct {
	Name               string `json:"name"`
	StopID             string `json:"stopId"`
	Arrival            string `json:"arrival"`
	Departure          string `json:"departure"`
	ScheduledArrival   string `json:"scheduledArrival"`
	ScheduledDeparture string `json:"scheduledDeparture"`
	Track              string `json:"track"`
	ScheduledTrack     string `json:"scheduledTrack"`
	Cancelled          bool   `json:"cancelled"`
}

type motisStopTime struct {
	Place          motisPlace  `json:"place"`
	Mode           string      `json:"mode"`
	RealTime       bool        `json:"realTime"`
	Headsign       string      `json:"headsign"`
	TripFrom       *motisPlace `json:"tripFrom"`
	TripTo         *motisPlace `json:"tripTo"`
	TripID         string      `json:"tripId"`
	RouteShortName string      `json:"routeShortName"`
	DisplayName    string      `json:"displayName"`
	Cancelled      bool        `json:"cancelled"`
	TripCancelled  bool        `json:"tripCancelled"`
}

func (c *transitousClient) fetchBoard(ctx context.Context, stopID string, arriveBy bool, limit int, mode string) ([]JourneyEntry, string, error) {
	params := url.Values{
		"stopId":    {stopID},
		"n":         {strconv.Itoa(limit)},
		"arriveBy":  {strconv.FormatBool(arriveBy)},
		"time":      {time.Now().UTC().Format(time.RFC3339)},
		"direction": {"LATER"},
	}
	if mode != "" {
		params.Set("mode", mode)
	}

	var resp motisStoptimesResponse
	if err := c.getJSON(ctx, "/api/v1/stoptimes", params, &resp); err != nil {
		return nil, "", err
	}

	entries := make([]JourneyEntry, 0, len(resp.StopTimes))
	for i, st := range resp.StopTimes {
		entries = append(entries, mapStopTime(st, resp.Place.Name, arriveBy, i))
	}
	if limit > 0 && len(entries) > limit {
		entries = entries[:limit]
	}
	return entries, strings.TrimSpace(resp.Place.Name), nil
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
	if st.TripFrom != nil && strings.TrimSpace(st.TripFrom.Name) != "" {
		origin = mapJourneyStop(st.TripFrom, false, st.RealTime)
	}

	var dest *JourneyStop
	if st.TripTo != nil && strings.TrimSpace(st.TripTo.Name) != "" {
		dest = mapJourneyStop(st.TripTo, true, st.RealTime)
	} else if strings.TrimSpace(st.Headsign) != "" {
		dest = &JourneyStop{Place: strings.TrimSpace(st.Headsign)}
	}

	direction := firstNonEmpty(st.Headsign)
	if direction == "" && dest != nil {
		direction = dest.Place
	}

	via := buildVia(origin, currentPlace, currentStop(sched, eff, delayed), dest)
	id := st.TripID
	if id == "" {
		id = fmt.Sprintf("%s-%d", stopIDFallback(st.Place.StopID), idx)
	}

	return JourneyEntry{
		ID:           id,
		TripID:       st.TripID,
		Place:        currentPlace,
		TimeSchedule: sched,
		Time:         firstNonEmpty(eff, sched),
		TimeDelayed:  delayed,
		Cancelled:    st.Cancelled || st.TripCancelled || st.Place.Cancelled,
		RealTime:     st.RealTime,
		Line:         line,
		Category:     category,
		Mode:         st.Mode,
		Platform:     firstNonEmpty(st.Place.Track, st.Place.ScheduledTrack),
		Direction:    direction,
		Origin:       origin,
		Destination:  dest,
		Via:          via,
	}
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
	delayed := ""
	if realTime && eff != "" && sched != "" && eff != sched {
		delayed = eff
	}
	return &JourneyStop{
		Place:        strings.TrimSpace(p.Name),
		TimeSchedule: sched,
		Time:         firstNonEmpty(eff, sched),
		TimeDelayed:  delayed,
	}
}

func currentStop(sched, eff, delayed string) *JourneyStop {
	return &JourneyStop{
		TimeSchedule: sched,
		Time:         firstNonEmpty(eff, sched),
		TimeDelayed:  delayed,
	}
}

func buildVia(origin *JourneyStop, currentPlace string, current *JourneyStop, dest *JourneyStop) []ViaStop {
	var via []ViaStop
	add := func(place, role string, stop *JourneyStop) {
		p := strings.TrimSpace(place)
		if p == "" {
			return
		}
		item := ViaStop{Place: p, Role: role}
		if stop != nil {
			item.TimeSchedule = stop.TimeSchedule
			item.Time = stop.Time
			item.TimeDelayed = stop.TimeDelayed
		}
		if len(via) > 0 && strings.EqualFold(via[len(via)-1].Place, p) {
			if role == "current" {
				via[len(via)-1] = item
			}
			return
		}
		via = append(via, item)
	}
	if origin != nil {
		add(origin.Place, "origin", origin)
	}
	add(currentPlace, "current", current)
	if dest != nil {
		add(dest.Place, "destination", dest)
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
	RealTime          bool         `json:"realTime"`
	From              motisPlace   `json:"from"`
	To                motisPlace   `json:"to"`
	IntermediateStops []motisPlace `json:"intermediateStops"`
}

func (c *transitousClient) fetchTripStops(ctx context.Context, tripID string) ([]ViaStop, error) {
	now := time.Now()
	c.mu.RLock()
	if entry, ok := c.tripCache[tripID]; ok && now.Before(entry.expiresAt) {
		c.mu.RUnlock()
		return entry.stops, nil
	}
	c.mu.RUnlock()

	params := url.Values{"tripId": {tripID}}
	var resp motisTripResponse
	if err := c.getJSON(ctx, "/api/v1/trip", params, &resp); err != nil {
		return nil, err
	}
	if len(resp.Legs) == 0 {
		return []ViaStop{}, nil
	}

	leg := resp.Legs[0]
	stops := make([]ViaStop, 0, len(leg.IntermediateStops)+2)
	appendStop := func(p motisPlace, role string, preferArrival bool) {
		name := strings.TrimSpace(p.Name)
		if name == "" {
			return
		}
		s := mapJourneyStop(&p, preferArrival, leg.RealTime)
		stops = append(stops, ViaStop{
			Place:        name,
			Role:         role,
			TimeSchedule: s.TimeSchedule,
			Time:         s.Time,
			TimeDelayed:  s.TimeDelayed,
		})
	}

	appendStop(leg.From, "origin", false)
	for _, mid := range leg.IntermediateStops {
		appendStop(mid, "via", true)
	}
	appendStop(leg.To, "destination", true)

	c.mu.Lock()
	if len(c.tripCache) >= maxTripCache {
		clear(c.tripCache)
	}
	c.tripCache[tripID] = cachedTrip{stops: stops, expiresAt: now.Add(tripCacheTTL)}
	c.mu.Unlock()
	return stops, nil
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
		return "S"
	case "SUBWAY", "METRO":
		if strings.HasPrefix(upperLine, "S") {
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
		return "RE"
	default:
		return firstNonEmpty(mode, line)
	}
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
