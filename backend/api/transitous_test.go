package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
)

func TestSearchStationsRanksGermanyAndDeduplicates(t *testing.T) {
	var gotUA string
	var gotText string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotUA = r.Header.Get("User-Agent")
		gotText = r.URL.Query().Get("text")
		if r.URL.Path != "/api/v1/geocode" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[
			{"id":"be-sncb_8026506","name":"PASSAU HBF","type":"STOP","country":"AT","importance":0.001,"modes":["HIGHSPEED_RAIL"]},
			{"id":"de-rail_passau","name":"Passau Hbf","type":"STOP","country":"DE","importance":0.009,"modes":["REGIONAL_RAIL"]},
			{"id":"de-poi_passau","name":"Passau Rathaus","type":"ADDRESS","country":"DE","importance":0.9,"modes":[]},
			{"id":"de-bus_passau","name":"Passau ZOB","type":"STOP","country":"DE","importance":0.002,"modes":["BUS"]}
		]`))
	}))
	defer upstream.Close()

	client := newTransitousClient(upstream.URL, "Oeffi-Web-Test/1.0")
	results, err := client.searchStations(t.Context(), "passau-hbf", 5)
	if err != nil {
		t.Fatalf("searchStations error: %v", err)
	}
	if gotUA != "Oeffi-Web-Test/1.0" {
		t.Fatalf("User-Agent = %q, want Oeffi-Web-Test/1.0", gotUA)
	}
	if gotText != "passau hbf" {
		t.Fatalf("geocode text = %q, want 'passau hbf'", gotText)
	}
	if len(results) != 2 {
		t.Fatalf("len(results) = %d, want 2 (%+v)", len(results), results)
	}
	if results[0].ID != "de-rail_passau" || results[0].Name != "Passau Hbf" || results[0].Slug != "passau-hbf" {
		t.Fatalf("unexpected top result: %+v", results[0])
	}
	if results[1].ID != "de-bus_passau" {
		t.Fatalf("unexpected second result: %+v", results[1])
	}
}

func TestSearchStationsPrefersExactNameOverHigherImportanceFuzzyHit(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[
			{"id":"de-muc_hbf_sued","name":"Hauptbahnhof Süd","type":"STOP","country":"DE","importance":0.0978,"modes":["HIGHSPEED_RAIL"]},
			{"id":"de-ber_hbf","name":"Berlin Hbf","type":"STOP","country":"DE","importance":0.0668,"modes":["HIGHSPEED_RAIL"]},
			{"id":"de-passau_zob","name":"Passau, ZOB","type":"STOP","country":"DE","importance":0.001,"modes":["BUS"]}
		]`))
	}))
	defer upstream.Close()

	client := newTransitousClient(upstream.URL, "Oeffi-Web-Test/1.0")
	results, err := client.searchStations(t.Context(), "Berlin Hbf", 5)
	if err != nil {
		t.Fatalf("searchStations error: %v", err)
	}
	if len(results) != 3 || results[0].ID != "de-ber_hbf" {
		t.Fatalf("expected Berlin Hbf first, got %+v", results)
	}
	if results[2].Slug != "passau-zob" {
		t.Fatalf("expected comma stripped from slug, got %q", results[2].Slug)
	}
}

func TestSearchStationsTreatsHauptbahnhofAsHbfAndPrefersHigherImportanceDE(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[
			{"id":"be-sncb_8026506","name":"PASSAU HBF","type":"STOP","country":"AT","importance":0.0,"modes":["HIGHSPEED_RAIL"]},
			{"id":"at-Railway-Current-Reference-Data-2027_de:09262:156:1:1","name":"Passau Hauptbahnhof","type":"STOP","country":"DE","importance":0.0088,"modes":["HIGHSPEED_RAIL","REGIONAL_RAIL"]}
		]`))
	}))
	defer upstream.Close()

	client := newTransitousClient(upstream.URL, "Oeffi-Web-Test/1.0")
	results, err := client.searchStations(t.Context(), "Passau Hbf", 5)
	if err != nil {
		t.Fatalf("searchStations error: %v", err)
	}
	if len(results) != 1 || results[0].ID != "at-Railway-Current-Reference-Data-2027_de:09262:156:1:1" {
		t.Fatalf("expected real DE Passau Hauptbahnhof, got %+v", results)
	}
}

func TestBoardEndpointsResolveCacheAndMapFields(t *testing.T) {
	var geocodeCalls atomic.Int32
	var stoptimesArriveBy string
	var stoptimesDirection string
	var stoptimesTime string
	var stoptimesStopID string

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/geocode":
			geocodeCalls.Add(1)
			_, _ = w.Write([]byte(`[
				{"id":"de-DELFI_de:06412:10","name":"Frankfurt (Main) Hbf","type":"STOP","country":"DE","importance":0.08,"modes":["HIGHSPEED_RAIL"]}
			]`))
		case "/api/v1/stoptimes":
			stoptimesArriveBy = r.URL.Query().Get("arriveBy")
			stoptimesDirection = r.URL.Query().Get("direction")
			stoptimesTime = r.URL.Query().Get("time")
			stoptimesStopID = r.URL.Query().Get("stopId")
			_, _ = w.Write([]byte(`{
				"place": {"name": "Frankfurt (Main) Hbf", "stopId": "de-DELFI_de:06412:10"},
				"stopTimes": [{
					"place": {
						"name": "Frankfurt (Main) Hbf",
						"stopId": "de-DELFI_de:06412:10:1",
						"scheduledDeparture": "2026-12-26T14:05:00Z",
						"departure": "2026-12-26T14:12:00Z",
						"scheduledArrival": "2026-12-26T14:00:00Z",
						"arrival": "2026-12-26T14:06:00Z",
						"track": "9",
						"scheduledTrack": "8"
					},
					"mode": "HIGHSPEED_RAIL",
					"realTime": true,
					"headsign": "München Hbf",
					"tripFrom": {
						"name": "Hamburg Hbf",
						"scheduledDeparture": "2026-12-26T10:10:00Z",
						"departure": "2026-12-26T10:10:00Z"
					},
					"tripTo": {
						"name": "München Hbf",
						"scheduledArrival": "2026-12-26T17:20:00Z",
						"arrival": "2026-12-26T17:27:00Z"
					},
					"tripId": "trip-123",
					"displayName": "ICE 583",
					"cancelled": false
				}]
			}`))
		default:
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer upstream.Close()

	srv := NewServer(Config{
		FrontendDir: t.TempDir(),
		BaseURL:     upstream.URL,
		UserAgent:   "Oeffi-Web-Test/1.0",
	})

	req := httptest.NewRequest(http.MethodGet, "/api/departures?station="+url.QueryEscape("Frankfurt (Main) Hbf")+"&limit=5", nil)
	rec := httptest.NewRecorder()
	srv.Echo.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/departures status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("X-Resolved-Stop-Id"); got != "de-DELFI_de:06412:10" {
		t.Fatalf("X-Resolved-Stop-Id = %q", got)
	}
	gotName, _ := url.PathUnescape(rec.Header().Get("X-Resolved-Name"))
	if gotName != "Frankfurt (Main) Hbf" {
		t.Fatalf("X-Resolved-Name = %q", gotName)
	}
	if stoptimesArriveBy != "false" || stoptimesStopID != "de-DELFI_de:06412:10" || stoptimesDirection != "LATER" || stoptimesTime == "" {
		t.Fatalf("stoptimes params arriveBy=%q direction=%q time=%q stopId=%q", stoptimesArriveBy, stoptimesDirection, stoptimesTime, stoptimesStopID)
	}

	var depResp struct {
		Departures []JourneyEntry `json:"departures"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &depResp); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if len(depResp.Departures) != 1 {
		t.Fatalf("expected 1 departure, got %d", len(depResp.Departures))
	}
	dep := depResp.Departures[0]
	if dep.Line != "ICE 583" || dep.Category != "ICE" || dep.Platform != "9" {
		t.Fatalf("unexpected mapped entry: %+v", dep)
	}
	if dep.TimeDelayed != "2026-12-26T14:12:00Z" {
		t.Fatalf("expected delayed time, got %q", dep.TimeDelayed)
	}
	if len(dep.Via) != 3 || dep.Via[0].Role != "origin" || dep.Via[1].Role != "current" || dep.Via[2].Role != "destination" {
		t.Fatalf("unexpected via: %+v", dep.Via)
	}

	// Second call using slug should hit cache (no second geocode call).
	arrReq := httptest.NewRequest(http.MethodGet, "/api/arrivals/frankfurt-main-hbf", nil)
	arrRec := httptest.NewRecorder()
	srv.Echo.ServeHTTP(arrRec, arrReq)
	if arrRec.Code != http.StatusOK {
		t.Fatalf("GET /api/arrivals/frankfurt-main-hbf status = %d", arrRec.Code)
	}
	if stoptimesArriveBy != "true" || stoptimesDirection != "LATER" || stoptimesTime == "" {
		t.Fatalf("expected arriveBy=true direction=LATER time!=empty for arrivals, got arriveBy=%q direction=%q time=%q", stoptimesArriveBy, stoptimesDirection, stoptimesTime)
	}
	if geocodeCalls.Load() != 1 {
		t.Fatalf("expected 1 geocode call (cached), got %d", geocodeCalls.Load())
	}
}

func TestBoardRejectsInvalidLimitAndSupportsDirectStopID(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/stoptimes" {
			t.Fatalf("expected direct stopId without geocode, got %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"place":{"name":"Passau Hbf"},"stopTimes":[]}`))
	}))
	defer upstream.Close()

	srv := NewServer(Config{
		FrontendDir: t.TempDir(),
		BaseURL:     upstream.URL,
	})

	badReq := httptest.NewRequest(http.MethodGet, "/api/departures?limit=-1", nil)
	badRec := httptest.NewRecorder()
	srv.Echo.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid limit, got %d", badRec.Code)
	}

	idReq := httptest.NewRequest(http.MethodGet, "/api/departures?stopId="+url.QueryEscape("de-DELFI_de:09262:156:1:1"), nil)
	idRec := httptest.NewRecorder()
	srv.Echo.ServeHTTP(idRec, idReq)
	if idRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for direct stopId, got %d (%s)", idRec.Code, idRec.Body.String())
	}
	gotName, _ := url.PathUnescape(idRec.Header().Get("X-Resolved-Name"))
	if gotName != "Passau Hbf" {
		t.Fatalf("expected resolved name from stoptimes place, got %q", gotName)
	}
}

func TestTripEndpointReturnsIntermediateStopsWithTimes(t *testing.T) {
	var upstreamCalls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalls.Add(1)
		if r.URL.Path != "/api/v1/trip" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		if got := r.URL.Query().Get("tripId"); got != "trip-42" {
			t.Fatalf("tripId = %q, want trip-42", got)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"legs": [{
				"realTime": true,
				"from": {"name": "München Hbf", "scheduledDeparture": "2026-12-26T10:00:00Z", "departure": "2026-12-26T10:00:00Z"},
				"intermediateStops": [
					{"name": "Freising", "scheduledArrival": "2026-12-26T10:25:00Z", "arrival": "2026-12-26T10:28:00Z"},
					{"name": "Landshut (Bay) Hbf", "scheduledArrival": "2026-12-26T10:50:00Z", "arrival": "2026-12-26T10:50:00Z"}
				],
				"to": {"name": "Passau Hbf", "scheduledArrival": "2026-12-26T12:15:00Z", "arrival": "2026-12-26T12:19:00Z"}
			}]
		}`))
	}))
	defer upstream.Close()

	srv := NewServer(Config{FrontendDir: t.TempDir(), BaseURL: upstream.URL})

	badReq := httptest.NewRequest(http.MethodGet, "/api/trip", nil)
	badRec := httptest.NewRecorder()
	srv.Echo.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 without tripId, got %d", badRec.Code)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/trip?tripId=trip-42", nil)
	rec := httptest.NewRecorder()
	srv.Echo.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}

	var parsed struct {
		Stops []ViaStop `json:"stops"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &parsed); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if len(parsed.Stops) != 4 {
		t.Fatalf("expected 4 stops, got %+v", parsed.Stops)
	}
	if parsed.Stops[1].Place != "Freising" || parsed.Stops[1].Role != "via" || parsed.Stops[1].TimeDelayed != "2026-12-26T10:28:00Z" {
		t.Fatalf("unexpected intermediate stop: %+v", parsed.Stops[1])
	}
	if parsed.Stops[2].TimeDelayed != "" {
		t.Fatalf("expected no delay for on-time stop, got %+v", parsed.Stops[2])
	}

	rec2 := httptest.NewRecorder()
	srv.Echo.ServeHTTP(rec2, req)
	if rec2.Code != http.StatusOK || upstreamCalls.Load() != 1 {
		t.Fatalf("expected cached trip response with 1 upstream call, got code=%d calls=%d", rec2.Code, upstreamCalls.Load())
	}
}

func TestOpenAPISpecEndpoint(t *testing.T) {
	srv := NewServer(Config{FrontendDir: t.TempDir()})
	req := httptest.NewRequest(http.MethodGet, "/openapi.yaml", nil)
	rec := httptest.NewRecorder()
	srv.Echo.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("GET /openapi.yaml status = %d", rec.Code)
	}
	body := rec.Body.String()
	for _, want := range []string{"openapi: 3.1.0", "/api/stations:", "/api/arrivals:", "/api/departures:", "/api/trip:"} {
		if !strings.Contains(body, want) {
			t.Fatalf("openapi.yaml missing %q", want)
		}
	}

	swReq := httptest.NewRequest(http.MethodGet, "/swagger", nil)
	swRec := httptest.NewRecorder()
	srv.Echo.ServeHTTP(swRec, swReq)
	if swRec.Code != http.StatusOK || !strings.Contains(swRec.Body.String(), "/openapi.yaml") {
		t.Fatalf("GET /swagger status=%d body=%s", swRec.Code, swRec.Body.String())
	}
}

func TestSiteInfoEndpoint(t *testing.T) {
	srv := NewServer(Config{
		FrontendDir:  t.TempDir(),
		SiteOwner:    "Max Mustermann",
		ImpressumURL: "https://example.com/impressum",
	})
	req := httptest.NewRequest(http.MethodGet, "/api/site-info", nil)
	rec := httptest.NewRecorder()
	srv.Echo.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/site-info status = %d", rec.Code)
	}
	var info SiteInfo
	if err := json.Unmarshal(rec.Body.Bytes(), &info); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if info.Owner != "Max Mustermann" || info.ImpressumURL != "https://example.com/impressum" {
		t.Fatalf("unexpected site info: %+v", info)
	}
}
