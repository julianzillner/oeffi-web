import { HttpClient, HttpParams, HttpResponse } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { finalize, map, Observable, of, shareReplay, tap } from 'rxjs';

const MAX_STATION_CACHE = 100;
const MAX_TRIP_CACHE = 100;
export type TransportFilter =
  | 'rail'
  | 'long_distance'
  | 'regional'
  | 'suburban'
  | 'subway'
  | 'tram'
  | 'bus'
  | 'ferry';

export interface TransportFilterOption {
  value: TransportFilter;
  label: string;
  icon: string;
}

export const TRANSPORT_MODE_MAP: Record<TransportFilter, string> = {
  rail: 'HIGHSPEED_RAIL,LONG_DISTANCE,NIGHT_RAIL,REGIONAL_RAIL,SUBURBAN,METRO,SUBWAY,TRAM,FERRY',
  long_distance: 'HIGHSPEED_RAIL,LONG_DISTANCE,NIGHT_RAIL',
  regional: 'REGIONAL_RAIL',
  suburban: 'SUBURBAN',
  subway: 'METRO,SUBWAY',
  tram: 'TRAM',
  bus: 'BUS,COACH',
  ferry: 'FERRY',
};

export const TRANSPORT_FILTER_OPTIONS: TransportFilterOption[] = [
  { value: 'rail', label: 'Alle Bahnen', icon: 'train' },
  { value: 'long_distance', label: 'Fernzüge', icon: 'speed' },
  { value: 'regional', label: 'Regional', icon: 'directions_railway' },
  { value: 'suburban', label: 'S-Bahn', icon: 'directions_subway' },
  { value: 'subway', label: 'U-Bahn', icon: 'subway' },
  { value: 'tram', label: 'Tram', icon: 'tram' },
  { value: 'bus', label: 'Bus', icon: 'directions_bus' },
  { value: 'ferry', label: 'Fähre', icon: 'directions_boat' },
];

export function isTransportFilter(raw: string | null | undefined): raw is TransportFilter {
  return Boolean(raw && raw in TRANSPORT_MODE_MAP);
}

@Service()
export class Api {
  private http = inject(HttpClient);
  private stationCache = new Map<string, StationsResponse>();
  private tripCache = new Map<string, TripDetails>();
  private tripInFlight = new Map<string, Observable<TripDetails>>();

  public getArrivalsByPlace(place: string): Observable<Arrivals> {
    return this.getArrivalsBoard(place).pipe(map((res) => res.data));
  }

  public getDeparturesByPlace(place: string): Observable<DeparturesResponse> {
    return this.getDeparturesBoard(place).pipe(map((res) => res.data));
  }

  public getArrivalsBoard(
    place: string,
    transport: TransportFilter = 'rail',
    time?: string,
  ): Observable<BoardResult<Arrivals>> {
    let params = new HttpParams()
      .set('station', place.trim())
      .set('mode', TRANSPORT_MODE_MAP[transport] ?? TRANSPORT_MODE_MAP.rail);
    if (time) {
      params = params.set('time', time);
    }
    return this.http
      .get<Arrivals>('/api/arrivals', { params, observe: 'response' })
      .pipe(map((res) => toBoardResult(res, { arrivals: [] })));
  }

  public getDeparturesBoard(
    place: string,
    transport: TransportFilter = 'rail',
    time?: string,
  ): Observable<BoardResult<DeparturesResponse>> {
    let params = new HttpParams()
      .set('station', place.trim())
      .set('mode', TRANSPORT_MODE_MAP[transport] ?? TRANSPORT_MODE_MAP.rail);
    if (time) {
      params = params.set('time', time);
    }
    return this.http
      .get<DeparturesResponse>('/api/departures', { params, observe: 'response' })
      .pipe(map((res) => toBoardResult(res, { departures: [] })));
  }

  public getPopularCities(): Observable<PopCity[]> {
    return this.http.get<PopCity[]>('/api/popular-cities');
  }

  public getSiteInfo(): Observable<SiteInfo> {
    return this.http.get<SiteInfo>('/api/site-info');
  }

  public getTripStops(tripId: string): Observable<Via[]> {
    return this.getTripDetails(tripId).pipe(map((details) => details.stops));
  }

  public getTripDetails(tripId: string, refresh = false): Observable<TripDetails> {
    const id = tripId.trim();
    if (!refresh) {
      const cached = this.tripCache.get(id);
      if (cached) {
        return of(cached);
      }
      const pending = this.tripInFlight.get(id);
      if (pending) {
        return pending;
      }
    }

    let params = new HttpParams().set('tripId', id);
    if (refresh) {
      params = params.set('refresh', 'true');
    }
    const req$ = this.http.get<TripDetails>('/api/trip', { params }).pipe(
      map((res) => ({
        stops: res.stops ?? [],
        line: res.line,
        category: res.category,
        mode: res.mode,
        direction: res.direction,
        agencyName: res.agencyName,
        realTime: res.realTime,
        cancelled: res.cancelled,
        onDemand: res.onDemand,
        updatedAt: res.updatedAt,
        archived: res.archived,
        alerts: res.alerts,
      })),
      tap((details) => {
        if (this.tripCache.size >= MAX_TRIP_CACHE) {
          const oldestKey = this.tripCache.keys().next().value;
          if (oldestKey !== undefined) {
            this.tripCache.delete(oldestKey);
          }
        }
        this.tripCache.set(id, details);
      }),
      finalize(() => {
        if (!refresh) {
          this.tripInFlight.delete(id);
        }
      }),
      shareReplay(1),
    );
    if (!refresh) {
      this.tripInFlight.set(id, req$);
    }
    return req$;
  }

  public getStations(query?: string): Observable<StationsResponse> {
    const trimmed = (query ?? '').trim();
    const cacheKey = trimmed.toLowerCase();
    const cached = this.stationCache.get(cacheKey);
    if (cached) {
      return of(cached);
    }

    const params = trimmed ? new HttpParams().set('q', trimmed) : undefined;
    return this.http.get<StationsResponse>('/api/stations', { params }).pipe(
      tap((res) => {
        if (this.stationCache.size >= MAX_STATION_CACHE) {
          const oldestKey = this.stationCache.keys().next().value;
          if (oldestKey !== undefined) {
            this.stationCache.delete(oldestKey);
          }
        }
        this.stationCache.set(cacheKey, res);
      }),
    );
  }

  public planRoute(req: PlanRequest): Observable<PlanResponse> {
    let params = new HttpParams()
      .set('from', req.from.trim())
      .set('to', req.to.trim());
    if (req.time) {
      params = params.set('time', req.time);
    }
    if (req.arriveBy) {
      params = params.set('arriveBy', 'true');
    }
    if (req.mode && req.mode !== 'all') {
      params = params.set('mode', TRANSPORT_MODE_MAP[req.mode] ?? TRANSPORT_MODE_MAP.rail);
    }
    if (req.maxTransfers !== undefined && req.maxTransfers !== null) {
      params = params.set('maxTransfers', String(req.maxTransfers));
    }
    if (req.numItineraries) {
      params = params.set('numItineraries', String(req.numItineraries));
    }
    if (req.pageCursor) {
      params = params.set('pageCursor', req.pageCursor);
    }
    return this.http.get<PlanResponse>('/api/plan', { params });
  }
}

export interface BoardResult<T> {
  data: T;
  resolvedName: string | null;
  resolvedStopId: string | null;
}

function toBoardResult<T>(res: HttpResponse<T>, fallback: T): BoardResult<T> {
  const rawName = res.headers.get('X-Resolved-Name');
  const rawStopId = res.headers.get('X-Resolved-Stop-Id');
  let resolvedName: string | null = null;
  if (rawName) {
    try {
      resolvedName = decodeURIComponent(rawName);
    } catch {
      resolvedName = rawName;
    }
  }
  return {
    data: res.body ?? fallback,
    resolvedName,
    resolvedStopId: rawStopId || null,
  };
}

export interface Station {
  slug: string;
  name: string;
  id: string;
  region?: string;
  country?: string;
}

export interface StationsResponse {
  stations: Station[];
}

export interface Arrivals {
  arrivals: JourneyEntry[];
}

export interface DeparturesResponse {
  departures: JourneyEntry[];
}

export interface JourneyStop {
  place: string;
  timeSchedule?: string;
  time?: string;
  timeDelayed?: string;
}

export interface Alert {
  header?: string;
  description?: string;
  url?: string;
}

export interface TripDetails {
  stops: Via[];
  line?: string;
  category?: string;
  mode?: string;
  direction?: string;
  agencyName?: string;
  realTime?: boolean;
  cancelled?: boolean;
  onDemand?: boolean;
  updatedAt?: string;
  archived?: boolean;
  alerts?: Alert[];
}

export interface JourneyEntry {
  id: string;
  tripId?: string;
  place?: string;
  timeSchedule?: string;
  time?: string;
  timeDelayed?: string;
  cancelled?: boolean;
  realTime?: boolean;
  onDemand?: boolean;
  line: string;
  category: string;
  mode?: string;
  agencyName?: string;
  platform?: string;
  platformSchedule?: string;
  direction?: string;
  alerts?: Alert[];
  origin?: JourneyStop;
  destination?: JourneyStop;
  via?: Via[];
}

export type Arrival = JourneyEntry;
export type Departure = JourneyEntry;

export interface Via {
  place: string;
  role: string;
  timeSchedule?: string;
  time?: string;
  timeDelayed?: string;
  arrivalSchedule?: string;
  arrival?: string;
  arrivalDelayed?: string;
  departureSchedule?: string;
  departure?: string;
  departureDelayed?: string;
  platform?: string;
  platformSchedule?: string;
  cancelled?: boolean;
  onDemand?: boolean;
  alerts?: Alert[];
}

export interface PopCity {
  name: string;
  state: string;
  route: string;
}

export interface SiteInfo {
  owner?: string;
  impressumUrl?: string;
}

export type PlanModeFilter = 'all' | TransportFilter;

export interface PlanRequest {
  from: string;
  to: string;
  time?: string;
  arriveBy?: boolean;
  mode?: PlanModeFilter;
  maxTransfers?: number;
  numItineraries?: number;
  pageCursor?: string;
}

export interface PlanLeg {
  mode: string;
  line?: string;
  category?: string;
  agencyName?: string;
  direction?: string;
  tripId?: string;
  startTime: string;
  endTime: string;
  startScheduled?: string;
  endScheduled?: string;
  startDelayed?: string;
  endDelayed?: string;
  duration: number;
  distance?: number;
  realTime?: boolean;
  cancelled?: boolean;
  onDemand?: boolean;
  from: Via;
  to: Via;
  intermediateStops?: Via[];
  alerts?: Alert[];
}

export interface Itinerary {
  duration: number;
  startTime: string;
  endTime: string;
  startScheduled?: string;
  endScheduled?: string;
  startDelayed?: string;
  endDelayed?: string;
  transfers: number;
  realTime?: boolean;
  cancelled?: boolean;
  legs: PlanLeg[];
}

export interface PlanResponse {
  from: Station;
  to: Station;
  time: string;
  arriveBy: boolean;
  previousPageCursor?: string;
  nextPageCursor?: string;
  itineraries: Itinerary[];
}
