package api

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/labstack/echo/v5"
)

const (
	defaultPlanItineraries = 6
	maxPlanItineraries     = 10
	maxAllowedTransfers    = 10
)

type PlanQuery struct {
	From           string
	To             string
	Time           time.Time
	ArriveBy       bool
	Mode           string
	MaxTransfers   *int
	NumItineraries int
	PageCursor     string
}

type PlanLeg struct {
	Mode              string    `json:"mode"`
	Line              string    `json:"line,omitempty"`
	Category          string    `json:"category,omitempty"`
	AgencyName        string    `json:"agencyName,omitempty"`
	Direction         string    `json:"direction,omitempty"`
	TripID            string    `json:"tripId,omitempty"`
	StartTime         string    `json:"startTime"`
	EndTime           string    `json:"endTime"`
	StartScheduled    string    `json:"startScheduled,omitempty"`
	EndScheduled      string    `json:"endScheduled,omitempty"`
	StartDelayed      string    `json:"startDelayed,omitempty"`
	EndDelayed        string    `json:"endDelayed,omitempty"`
	Duration          int       `json:"duration"`
	Distance          float64   `json:"distance,omitempty"`
	RealTime          bool      `json:"realTime,omitempty"`
	Cancelled         bool      `json:"cancelled,omitempty"`
	OnDemand          bool      `json:"onDemand,omitempty"`
	From              ViaStop   `json:"from"`
	To                ViaStop   `json:"to"`
	IntermediateStops []ViaStop `json:"intermediateStops,omitempty"`
	Alerts            []Alert   `json:"alerts,omitempty"`
}

type Itinerary struct {
	Duration       int       `json:"duration"`
	StartTime      string    `json:"startTime"`
	EndTime        string    `json:"endTime"`
	StartScheduled string    `json:"startScheduled,omitempty"`
	EndScheduled   string    `json:"endScheduled,omitempty"`
	StartDelayed   string    `json:"startDelayed,omitempty"`
	EndDelayed     string    `json:"endDelayed,omitempty"`
	Transfers      int       `json:"transfers"`
	RealTime       bool      `json:"realTime,omitempty"`
	Cancelled      bool      `json:"cancelled,omitempty"`
	Legs           []PlanLeg `json:"legs"`
}

type PlanResponse struct {
	From               Station     `json:"from"`
	To                 Station     `json:"to"`
	Time               string      `json:"time"`
	ArriveBy           bool        `json:"arriveBy"`
	PreviousPageCursor string      `json:"previousPageCursor,omitempty"`
	NextPageCursor     string      `json:"nextPageCursor,omitempty"`
	Itineraries        []Itinerary `json:"itineraries"`
}

type motisPlanResponse struct {
	PreviousPageCursor string           `json:"previousPageCursor"`
	NextPageCursor     string           `json:"nextPageCursor"`
	Itineraries        []motisItinerary `json:"itineraries"`
}

type motisItinerary struct {
	Duration  int            `json:"duration"`
	StartTime string         `json:"startTime"`
	EndTime   string         `json:"endTime"`
	Transfers int            `json:"transfers"`
	Legs      []motisPlanLeg `json:"legs"`
}

type motisPlanLeg struct {
	Mode               string       `json:"mode"`
	StartTime          string       `json:"startTime"`
	EndTime            string       `json:"endTime"`
	ScheduledStartTime string       `json:"scheduledStartTime"`
	ScheduledEndTime   string       `json:"scheduledEndTime"`
	Duration           int          `json:"duration"`
	Distance           float64      `json:"distance"`
	RealTime           bool         `json:"realTime"`
	Cancelled          bool         `json:"cancelled"`
	Headsign           string       `json:"headsign"`
	AgencyName         string       `json:"agencyName"`
	TripID             string       `json:"tripId"`
	RouteShortName     string       `json:"routeShortName"`
	DisplayName        string       `json:"displayName"`
	From               motisPlace   `json:"from"`
	To                 motisPlace   `json:"to"`
	IntermediateStops  []motisPlace `json:"intermediateStops"`
	Alerts             []motisAlert `json:"alerts"`
}

func (s *Server) handlePlan(c *echo.Context) error {
	rawFrom := firstNonEmpty(c.QueryParam("from"), c.QueryParam("fromPlace"))
	rawTo := firstNonEmpty(c.QueryParam("to"), c.QueryParam("toPlace"))
	if rawFrom == "" || rawTo == "" {
		return c.JSON(http.StatusBadRequest, errJSON("Pflichtparameter 'from' und 'to' werden benötigt."))
	}

	queryTime, err := parsePlanTime(c.QueryParam("time"))
	if err != nil {
		return c.JSON(http.StatusBadRequest, errJSON("Ungültiger Parameter 'time' (erwartet ISO-8601 / RFC3339)."))
	}

	arriveBy, err := parseOptionalBool(c.QueryParam("arriveBy"))
	if err != nil {
		return c.JSON(http.StatusBadRequest, errJSON("Ungültiger Parameter 'arriveBy'."))
	}

	maxTransfers, err := parseOptionalRangeInt(c.QueryParam("maxTransfers"), 0, maxAllowedTransfers)
	if err != nil {
		return c.JSON(http.StatusBadRequest, errJSON("Ungültiger Parameter 'maxTransfers' (0–10)."))
	}

	numItineraries, err := parseBoundedInt(c.QueryParam("numItineraries"), defaultPlanItineraries, 1, maxPlanItineraries)
	if err != nil {
		return c.JSON(http.StatusBadRequest, errJSON("Ungültiger Parameter 'numItineraries' (1–10)."))
	}

	ctx := c.Request().Context()
	fromSt, found, err := s.transitous.resolveStation(ctx, rawFrom)
	if err != nil {
		c.Echo().Logger.Error("Origin resolution failed", "error", err, "from", rawFrom)
		return c.JSON(http.StatusBadGateway, errJSON("Transitous API ist aktuell nicht erreichbar."))
	}
	if !found {
		return c.JSON(http.StatusNotFound, errJSON(fmt.Sprintf("Startbahnhof '%s' nicht gefunden.", rawFrom)))
	}

	toSt, found, err := s.transitous.resolveStation(ctx, rawTo)
	if err != nil {
		c.Echo().Logger.Error("Destination resolution failed", "error", err, "to", rawTo)
		return c.JSON(http.StatusBadGateway, errJSON("Transitous API ist aktuell nicht erreichbar."))
	}
	if !found {
		return c.JSON(http.StatusNotFound, errJSON(fmt.Sprintf("Zielbahnhof '%s' nicht gefunden.", rawTo)))
	}

	if fromSt.ID == toSt.ID {
		return c.JSON(http.StatusBadRequest, errJSON("Start- und Zielbahnhof dürfen nicht identisch sein."))
	}

	plan, err := s.transitous.fetchPlan(ctx, PlanQuery{
		From:           fromSt.ID,
		To:             toSt.ID,
		Time:           queryTime,
		ArriveBy:       arriveBy,
		Mode:           strings.TrimSpace(c.QueryParam("mode")),
		MaxTransfers:   maxTransfers,
		NumItineraries: numItineraries,
		PageCursor:     strings.TrimSpace(c.QueryParam("pageCursor")),
	})
	if err != nil {
		c.Echo().Logger.Error("Transitous plan request failed", "error", err, "from", fromSt.ID, "to", toSt.ID)
		return c.JSON(http.StatusBadGateway, errJSON("Routenplanung ist aktuell nicht erreichbar."))
	}

	plan.From = fromSt
	plan.To = toSt
	if plan.From.Name == "" && len(plan.Itineraries) > 0 && len(plan.Itineraries[0].Legs) > 0 {
		plan.From.Name = plan.Itineraries[0].Legs[0].From.Place
	}
	if plan.To.Name == "" && len(plan.Itineraries) > 0 && len(plan.Itineraries[0].Legs) > 0 {
		lastLegs := plan.Itineraries[0].Legs
		plan.To.Name = lastLegs[len(lastLegs)-1].To.Place
	}

	return c.JSON(http.StatusOK, plan)
}

func (c *transitousClient) fetchPlan(ctx context.Context, q PlanQuery) (PlanResponse, error) {
	queryTime := q.Time
	if queryTime.IsZero() {
		queryTime = time.Now()
	}
	utcTime := queryTime.UTC().Format(time.RFC3339)

	numItin := q.NumItineraries
	if numItin <= 0 {
		numItin = defaultPlanItineraries
	}

	params := url.Values{
		"fromPlace":         {q.From},
		"toPlace":           {q.To},
		"time":              {utcTime},
		"arriveBy":          {strconv.FormatBool(q.ArriveBy)},
		"numItineraries":    {strconv.Itoa(numItin)},
		"detailedTransfers": {"false"},
	}
	if q.Mode != "" {
		params.Set("transitModes", q.Mode)
	}
	if q.MaxTransfers != nil {
		params.Set("maxTransfers", strconv.Itoa(*q.MaxTransfers))
	}
	if q.PageCursor != "" {
		params.Set("pageCursor", q.PageCursor)
	}

	var resp motisPlanResponse
	if err := c.getJSON(ctx, "/api/v1/plan", params, &resp); err != nil {
		return PlanResponse{}, err
	}

	itineraries := make([]Itinerary, 0, len(resp.Itineraries))
	for _, it := range resp.Itineraries {
		itineraries = append(itineraries, mapItinerary(it))
	}

	return PlanResponse{
		Time:               utcTime,
		ArriveBy:           q.ArriveBy,
		PreviousPageCursor: strings.TrimSpace(resp.PreviousPageCursor),
		NextPageCursor:     strings.TrimSpace(resp.NextPageCursor),
		Itineraries:        itineraries,
	}, nil
}

func mapItinerary(it motisItinerary) Itinerary {
	legs := make([]PlanLeg, 0, len(it.Legs))
	realTime := false
	cancelled := false
	for _, rawLeg := range it.Legs {
		leg := mapPlanLeg(rawLeg)
		if leg.RealTime {
			realTime = true
		}
		if leg.Cancelled {
			cancelled = true
		}
		legs = append(legs, leg)
	}

	startTime := strings.TrimSpace(it.StartTime)
	endTime := strings.TrimSpace(it.EndTime)
	var startScheduled, endScheduled, startDelayed, endDelayed string
	if len(legs) > 0 {
		first := legs[0]
		last := legs[len(legs)-1]
		if startTime == "" {
			startTime = first.StartTime
		}
		if endTime == "" {
			endTime = last.EndTime
		}
		startScheduled = first.StartScheduled
		startDelayed = first.StartDelayed
		endScheduled = last.EndScheduled
		endDelayed = last.EndDelayed
	}

	duration := it.Duration
	if duration <= 0 {
		duration = diffSeconds(startTime, endTime)
	}
	transfers := it.Transfers
	if transfers < 0 {
		transfers = 0
	}

	return Itinerary{
		Duration:       duration,
		StartTime:      startTime,
		EndTime:        endTime,
		StartScheduled: startScheduled,
		EndScheduled:   endScheduled,
		StartDelayed:   startDelayed,
		EndDelayed:     endDelayed,
		Transfers:      transfers,
		RealTime:       realTime,
		Cancelled:      cancelled,
		Legs:           legs,
	}
}

func mapPlanLeg(leg motisPlanLeg) PlanLeg {
	mode := strings.ToUpper(strings.TrimSpace(leg.Mode))
	isWalk := isNonTransitMode(mode)

	startSchedRaw := firstNonEmpty(leg.ScheduledStartTime, leg.From.ScheduledDeparture, leg.StartTime, leg.From.Departure)
	startEffRaw := firstNonEmpty(leg.StartTime, leg.From.Departure, leg.ScheduledStartTime, leg.From.ScheduledDeparture)
	endSchedRaw := firstNonEmpty(leg.ScheduledEndTime, leg.To.ScheduledArrival, leg.EndTime, leg.To.Arrival)
	endEffRaw := firstNonEmpty(leg.EndTime, leg.To.Arrival, leg.ScheduledEndTime, leg.To.ScheduledArrival)

	startSched, startTime, startDelayed := mapTimeFields(startSchedRaw, startEffRaw, leg.RealTime)
	endSched, endTime, endDelayed := mapTimeFields(endSchedRaw, endEffRaw, leg.RealTime)

	fromPlace := leg.From
	if strings.TrimSpace(fromPlace.Departure) == "" {
		fromPlace.Departure = startEffRaw
	}
	if strings.TrimSpace(fromPlace.ScheduledDeparture) == "" {
		fromPlace.ScheduledDeparture = startSchedRaw
	}
	toPlace := leg.To
	if strings.TrimSpace(toPlace.Arrival) == "" {
		toPlace.Arrival = endEffRaw
	}
	if strings.TrimSpace(toPlace.ScheduledArrival) == "" {
		toPlace.ScheduledArrival = endSchedRaw
	}

	fromStop := buildViaStop(fromPlace, "", "origin", false, leg.RealTime)
	toStop := buildViaStop(toPlace, "", "destination", true, leg.RealTime)

	var intermediate []ViaStop
	if len(leg.IntermediateStops) > 0 {
		intermediate = make([]ViaStop, 0, len(leg.IntermediateStops))
		for _, mid := range leg.IntermediateStops {
			if strings.TrimSpace(mid.Name) == "" {
				continue
			}
			intermediate = append(intermediate, buildViaStop(mid, "", "via", true, leg.RealTime))
		}
	}

	var line, category string
	if isWalk {
		category = mode
	} else {
		line = firstNonEmpty(leg.DisplayName, leg.RouteShortName, mode)
		category = classifyCategory(mode, line)
	}

	alerts := mergeAlerts(mapAlerts(leg.Alerts), mapAlerts(leg.From.Alerts), mapAlerts(leg.To.Alerts))
	var onDemand bool
	if !isWalk {
		onDemand = detectOnDemand(
			mode,
			leg.From.PickupType,
			leg.To.DropOffType,
			[]string{line, leg.DisplayName, leg.RouteShortName},
			alerts,
		)
	}

	duration := leg.Duration
	if duration <= 0 {
		duration = diffSeconds(startTime, endTime)
	}

	return PlanLeg{
		Mode:              mode,
		Line:              line,
		Category:          category,
		AgencyName:        strings.TrimSpace(leg.AgencyName),
		Direction:         strings.TrimSpace(leg.Headsign),
		TripID:            strings.TrimSpace(leg.TripID),
		StartTime:         startTime,
		EndTime:           endTime,
		StartScheduled:    startSched,
		EndScheduled:      endSched,
		StartDelayed:      startDelayed,
		EndDelayed:        endDelayed,
		Duration:          duration,
		Distance:          leg.Distance,
		RealTime:          leg.RealTime,
		Cancelled:         leg.Cancelled || leg.From.Cancelled || leg.To.Cancelled,
		OnDemand:          onDemand,
		From:              fromStop,
		To:                toStop,
		IntermediateStops: intermediate,
		Alerts:            alerts,
	}
}

func isNonTransitMode(mode string) bool {
	switch mode {
	case "WALK", "BIKE", "CAR", "CAR_PARKING", "CAR_DROPOFF":
		return true
	default:
		return false
	}
}

func diffSeconds(startRaw, endRaw string) int {
	start, err1 := time.Parse(time.RFC3339, strings.TrimSpace(startRaw))
	end, err2 := time.Parse(time.RFC3339, strings.TrimSpace(endRaw))
	if err1 != nil || err2 != nil {
		return 0
	}
	secs := int(end.Sub(start).Seconds())
	if secs < 0 {
		return 0
	}
	return secs
}

func parsePlanTime(raw string) (time.Time, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return time.Now().UTC(), nil
	}
	if t, err := time.Parse(time.RFC3339Nano, trimmed); err == nil {
		return t.UTC(), nil
	}
	loc := time.Local
	if berlin, err := time.LoadLocation("Europe/Berlin"); err == nil {
		loc = berlin
	}
	for _, layout := range []string{"2006-01-02T15:04:05", "2006-01-02T15:04"} {
		if t, err := time.ParseInLocation(layout, trimmed, loc); err == nil {
			return t.UTC(), nil
		}
	}
	return time.Time{}, fmt.Errorf("invalid time: %q", raw)
}

func parseOptionalBool(raw string) (bool, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false, nil
	}
	return strconv.ParseBool(trimmed)
}

func parseOptionalRangeInt(raw string, minVal, maxVal int) (*int, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, nil
	}
	n, err := strconv.Atoi(trimmed)
	if err != nil || n < minVal || n > maxVal {
		return nil, fmt.Errorf("invalid int: %q", raw)
	}
	return &n, nil
}

func parseBoundedInt(raw string, fallback, minVal, maxVal int) (int, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return fallback, nil
	}
	n, err := strconv.Atoi(trimmed)
	if err != nil || n < minVal || n > maxVal {
		return 0, fmt.Errorf("invalid int: %q", raw)
	}
	return n, nil
}
