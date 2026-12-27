import { HttpClient, HttpParams, HttpResponse } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { finalize, map, Observable, of, shareReplay, tap } from 'rxjs';

const MAX_STATION_CACHE = 100;
const MAX_TRIP_CACHE = 100;
export type TransportFilter = 'rail' | 'bus';
const RAIL_MODES =
  'HIGHSPEED_RAIL,LONG_DISTANCE,NIGHT_RAIL,REGIONAL_RAIL,SUBURBAN,METRO,SUBWAY,TRAM,FERRY';
const BUS_MODES = 'BUS,COACH';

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
  ): Observable<BoardResult<Arrivals>> {
    const params = new HttpParams()
      .set('station', place.trim())
      .set('mode', transport === 'bus' ? BUS_MODES : RAIL_MODES);
    return this.http
      .get<Arrivals>('/api/arrivals', { params, observe: 'response' })
      .pipe(map((res) => toBoardResult(res, { arrivals: [] })));
  }

  public getDeparturesBoard(
    place: string,
    transport: TransportFilter = 'rail',
  ): Observable<BoardResult<DeparturesResponse>> {
    const params = new HttpParams()
      .set('station', place.trim())
      .set('mode', transport === 'bus' ? BUS_MODES : RAIL_MODES);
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

  public getTripDetails(tripId: string): Observable<TripDetails> {
    const id = tripId.trim();
    const cached = this.tripCache.get(id);
    if (cached) {
      return of(cached);
    }
    const pending = this.tripInFlight.get(id);
    if (pending) {
      return pending;
    }

    const params = new HttpParams().set('tripId', id);
    const req$ = this.http.get<TripDetails>('/api/trip', { params }).pipe(
      map((res) => ({
        stops: res.stops ?? [],
        agencyName: res.agencyName,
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
      finalize(() => this.tripInFlight.delete(id)),
      shareReplay(1),
    );
    this.tripInFlight.set(id, req$);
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
  agencyName?: string;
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
