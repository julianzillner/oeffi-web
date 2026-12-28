import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatAutocompleteModule, MatAutocompleteSelectedEvent } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  catchError,
  debounceTime,
  distinctUntilChanged,
  map,
  of,
  startWith,
  Subject,
  switchMap,
  tap,
} from 'rxjs';
import {
  Alert,
  Api,
  Itinerary,
  PlanLeg,
  PlanModeFilter,
  PlanRequest,
  PlanResponse,
  Station,
  Via,
} from '../api';
import { formatDayLabel, getLocalDayKey } from '../common/date-label';
import { DayDivider } from '../common/day-divider/day-divider';
import { JourneyAlerts } from '../common/journey-card/journey-alerts/journey-alerts';
import { Route } from '../common/route/route';
import { TrainDisplay } from '../common/train-display/train-display';

interface ItineraryView {
  key: string;
  itinerary: Itinerary;
  dayDivider: string;
  startScheduled: string;
  startActual: string;
  startIsDelayed: boolean;
  endScheduled: string;
  endActual: string;
  endIsDelayed: boolean;
  durationLabel: string;
  transfersLabel: string;
  departurePlatform: string;
  departurePlatformSchedule: string;
  alertCount: number;
  legs: LegView[];
}

interface LegView {
  leg: PlanLeg;
  isWalk: boolean;
  startScheduled: string;
  startActual: string;
  startIsDelayed: boolean;
  endScheduled: string;
  endActual: string;
  endIsDelayed: boolean;
  durationLabel: string;
  distanceLabel: string;
  fromSlug: string;
  toSlug: string;
  waitMinutesBefore: number;
  routeStops: Via[];
  intermediateCount: number;
  expandKey: string;
}

const NON_TRANSIT_MODES = new Set(['WALK', 'BIKE', 'CAR', 'CAR_PARKING', 'CAR_DROPOFF']);

function toLocalDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toLocalTimeInput(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}

function slugifyPlace(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ß/g, 'ss')
    .replace(/[-–()/.,]+/g, ' ')
    .replace(/\bhauptbahnhof\b/g, 'hbf')
    .replace(/\bbahnhof\b/g, 'bf')
    .trim()
    .replace(/\s+/g, '-');
}

@Component({
  imports: [
    ReactiveFormsModule,
    RouterLink,
    MatFormFieldModule,
    MatInputModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatIconModule,
    MatProgressSpinnerModule,
    DayDivider,
    TrainDisplay,
    JourneyAlerts,
    Route,
  ],
  selector: 'app-route-planner',
  styleUrl: './route-planner.scss',
  templateUrl: './route-planner.html',
})
export class RoutePlanner implements OnInit {
  private api = inject(Api);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  public fromControl = new FormControl<string | Station>('', { nonNullable: true });
  public toControl = new FormControl<string | Station>('', { nonNullable: true });
  public dateControl = new FormControl<string>(toLocalDateInput(new Date()), { nonNullable: true });
  public timeControl = new FormControl<string>(toLocalTimeInput(new Date()), { nonNullable: true });
  public arriveBy = signal(false);
  public modeFilter = signal<PlanModeFilter>('all');
  public directOnly = signal(false);

  public fromOptions = signal<Station[]>([]);
  public toOptions = signal<Station[]>([]);
  public isLoading = signal(false);
  public hasSearched = signal(false);
  public errorMessage = signal<string | null>(null);
  public planResult = signal<PlanResponse | null>(null);
  public expandedKey = signal<string | null>(null);
  public expandedLegs = signal<Record<string, boolean>>({});

  private defaultStations: Station[] = [];
  private lastRequest: PlanRequest | null = null;
  private searchTrigger$ = new Subject<{ req: PlanRequest; syncUrl: boolean; replaceUrl: boolean }>();

  public itineraryViews = computed<ItineraryView[]>(() => {
    const res = this.planResult();
    if (!res || !res.itineraries?.length) {
      return [];
    }
    let prevDayKey = '';
    return res.itineraries.map((it, idx) => this.toItineraryView(it, idx, prevDayKey, (k) => (prevDayKey = k)));
  });

  public hasPrevious = computed(() => Boolean(this.planResult()?.previousPageCursor));
  public hasNext = computed(() => Boolean(this.planResult()?.nextPageCursor));

  ngOnInit(): void {
    this.api
      .getStations()
      .pipe(
        catchError(() => of({ stations: [] })),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((res) => {
        this.defaultStations = res.stations ?? [];
        if (!this.getControlText(this.fromControl)) {
          this.fromOptions.set(this.defaultStations);
        }
        if (!this.getControlText(this.toControl)) {
          this.toOptions.set(this.defaultStations);
        }
      });

    this.setupAutocomplete(this.fromControl, this.fromOptions);
    this.setupAutocomplete(this.toControl, this.toOptions);

    this.searchTrigger$
      .pipe(
        tap(({ req, syncUrl, replaceUrl }) => {
          this.errorMessage.set(null);
          this.isLoading.set(true);
          this.expandedKey.set(null);
          this.expandedLegs.set({});
          if (syncUrl) {
            this.syncQueryParams(req, replaceUrl);
          }
        }),
        switchMap(({ req }) =>
          this.api.planRoute(req).pipe(
            map((res) => ({ ok: true as const, res })),
            catchError((err: unknown) => of({ ok: false as const, message: this.extractError(err) })),
          ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((outcome) => {
        this.isLoading.set(false);
        this.hasSearched.set(true);
        if (!outcome.ok) {
          this.planResult.set(null);
          this.errorMessage.set(outcome.message);
          return;
        }
        const res = outcome.res;
        this.planResult.set(res);
        if (res.from?.name) {
          this.fromControl.setValue(res.from, { emitEvent: false });
        }
        if (res.to?.name) {
          this.toControl.setValue(res.to, { emitEvent: false });
        }
      });

    this.initFromQueryParams();
  }

  public displayStation = (value: string | Station | null): string => {
    if (!value) {
      return '';
    }
    return typeof value === 'string' ? value : value.name;
  };

  public onStationSelected(control: FormControl<string | Station>, event: MatAutocompleteSelectedEvent): void {
    const station = event.option.value as Station;
    if (station) {
      control.setValue(station, { emitEvent: false });
      this.errorMessage.set(null);
    }
  }

  public swapStations(): void {
    const prevFrom = this.fromControl.value;
    const prevTo = this.toControl.value;
    this.fromControl.setValue(prevTo, { emitEvent: false });
    this.toControl.setValue(prevFrom, { emitEvent: false });
    this.errorMessage.set(null);
  }

  public setPresetNow(): void {
    const now = new Date();
    this.arriveBy.set(false);
    this.dateControl.setValue(toLocalDateInput(now));
    this.timeControl.setValue(toLocalTimeInput(now));
  }

  public setPresetPlusHour(): void {
    const next = new Date(Date.now() + 60 * 60 * 1000);
    this.arriveBy.set(false);
    this.dateControl.setValue(toLocalDateInput(next));
    this.timeControl.setValue(toLocalTimeInput(next));
  }

  public setPresetTomorrowMorning(): void {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(8, 0, 0, 0);
    this.arriveBy.set(false);
    this.dateControl.setValue(toLocalDateInput(tomorrow));
    this.timeControl.setValue(toLocalTimeInput(tomorrow));
  }

  public onSubmit(event?: Event): void {
    event?.preventDefault();
    const from = this.getStationKey(this.fromControl.value);
    const to = this.getStationKey(this.toControl.value);

    if (!from || !to) {
      this.errorMessage.set('Bitte Start- und Zielbahnhof eingeben.');
      return;
    }
    if (from.toLowerCase() === to.toLowerCase()) {
      this.errorMessage.set('Start- und Zielbahnhof dürfen nicht identisch sein.');
      return;
    }

    const isoTime = this.buildIsoTime(this.dateControl.value, this.timeControl.value);
    if (!isoTime) {
      this.errorMessage.set('Bitte gültiges Datum und gültige Uhrzeit wählen.');
      return;
    }

    const req: PlanRequest = {
      from,
      to,
      time: isoTime,
      arriveBy: this.arriveBy(),
      mode: this.modeFilter(),
      maxTransfers: this.directOnly() ? 0 : undefined,
      numItineraries: 6,
    };
    this.lastRequest = req;
    this.searchTrigger$.next({ req, syncUrl: true, replaceUrl: false });
  }

  public loadPrevious(): void {
    const cursor = this.planResult()?.previousPageCursor;
    if (!cursor || !this.lastRequest || this.isLoading()) {
      return;
    }
    this.searchTrigger$.next({
      req: { ...this.lastRequest, pageCursor: cursor },
      syncUrl: false,
      replaceUrl: true,
    });
  }

  public loadNext(): void {
    const cursor = this.planResult()?.nextPageCursor;
    if (!cursor || !this.lastRequest || this.isLoading()) {
      return;
    }
    this.searchTrigger$.next({
      req: { ...this.lastRequest, pageCursor: cursor },
      syncUrl: false,
      replaceUrl: true,
    });
  }

  public toggleItinerary(key: string): void {
    this.expandedKey.update((cur) => (cur === key ? null : key));
  }

  public toggleLegStops(expandKey: string, event: Event): void {
    event.stopPropagation();
    this.expandedLegs.update((mapState) => ({
      ...mapState,
      [expandKey]: !mapState[expandKey],
    }));
  }

  public isLegStopsOpen(expandKey: string): boolean {
    return Boolean(this.expandedLegs()[expandKey]);
  }

  public clearStation(control: FormControl<string | Station>, target: 'from' | 'to'): void {
    control.setValue('');
    this.errorMessage.set(null);
    if (target === 'from') {
      this.fromOptions.set(this.defaultStations);
    } else {
      this.toOptions.set(this.defaultStations);
    }
  }

  private initFromQueryParams(): void {
    const q = this.route.snapshot.queryParamMap;
    const from = (q.get('from') ?? '').trim();
    const to = (q.get('to') ?? '').trim();
    const rawTime = (q.get('time') ?? '').trim();
    const arriveBy = q.get('arriveBy') === 'true';
    const rawMode = (q.get('mode') ?? '').trim();
    const direct = q.get('direct') === 'true';

    if (from) {
      this.fromControl.setValue(from, { emitEvent: false });
    }
    if (to) {
      this.toControl.setValue(to, { emitEvent: false });
    }
    this.arriveBy.set(arriveBy);
    if (rawMode === 'rail' || rawMode === 'bus' || rawMode === 'all') {
      this.modeFilter.set(rawMode);
    }
    this.directOnly.set(direct);

    if (rawTime) {
      const parsed = new Date(rawTime);
      if (!Number.isNaN(parsed.getTime())) {
        this.dateControl.setValue(toLocalDateInput(parsed), { emitEvent: false });
        this.timeControl.setValue(toLocalTimeInput(parsed), { emitEvent: false });
      }
    }

    if (from && to && from.toLowerCase() !== to.toLowerCase()) {
      const isoTime = this.buildIsoTime(this.dateControl.value, this.timeControl.value);
      const req: PlanRequest = {
        from,
        to,
        time: isoTime ?? undefined,
        arriveBy,
        mode: this.modeFilter(),
        maxTransfers: direct ? 0 : undefined,
        numItineraries: 6,
      };
      this.lastRequest = req;
      this.searchTrigger$.next({ req, syncUrl: false, replaceUrl: true });
    }
  }

  private syncQueryParams(req: PlanRequest, replaceUrl: boolean): void {
    const queryParams: Record<string, string | null> = {
      from: req.from,
      to: req.to,
      time: req.time ?? null,
      arriveBy: req.arriveBy ? 'true' : null,
      mode: req.mode && req.mode !== 'all' ? req.mode : null,
      direct: req.maxTransfers === 0 ? 'true' : null,
    };
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      replaceUrl,
    });
  }

  private setupAutocomplete(
    control: FormControl<string | Station>,
    targetOptions: ReturnType<typeof signal<Station[]>>,
  ): void {
    control.valueChanges
      .pipe(
        startWith(control.value),
        map((val) => (typeof val === 'string' ? val : val.name).trim()),
        debounceTime(150),
        distinctUntilChanged(),
        switchMap((query) => {
          if (query.length < 2) {
            return of(this.filterDefaults(query));
          }
          return this.api.getStations(query).pipe(
            map((res) => res.stations ?? []),
            catchError(() => of(this.filterDefaults(query))),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((stations) => targetOptions.set(stations));
  }

  private filterDefaults(query: string): Station[] {
    if (!query) {
      return this.defaultStations;
    }
    const q = query.toLowerCase();
    return this.defaultStations.filter(
      (s) => s.name.toLowerCase().includes(q) || s.slug.toLowerCase().includes(q),
    );
  }

  private getControlText(control: FormControl<string | Station>): string {
    const value = control.value;
    return (typeof value === 'string' ? value : value.name).trim();
  }

  private getStationKey(value: string | Station): string {
    if (typeof value === 'string') {
      return value.trim();
    }
    return value.slug?.trim() || value.id?.trim() || value.name.trim();
  }

  private buildIsoTime(dateStr: string, timeStr: string): string | null {
    const d = dateStr.trim();
    const t = timeStr.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{2}:\d{2}$/.test(t)) {
      return null;
    }
    const local = new Date(`${d}T${t}:00`);
    if (Number.isNaN(local.getTime())) {
      return null;
    }
    return local.toISOString();
  }

  private toItineraryView(
    it: Itinerary,
    idx: number,
    prevDayKey: string,
    setPrevDayKey: (k: string) => void,
  ): ItineraryView {
    const key = `${it.startTime}|${it.endTime}|${idx}`;
    const startRef = it.startDelayed ?? it.startTime;
    const dayKey = getLocalDayKey(startRef);
    const todayKey = getLocalDayKey(new Date().toISOString());
    let dayDivider = '';
    if (dayKey && ((idx === 0 && dayKey !== todayKey) || (idx > 0 && prevDayKey && dayKey !== prevDayKey))) {
      dayDivider = formatDayLabel(startRef);
    }
    if (dayKey) {
      setPrevDayKey(dayKey);
    }

    const startPair = this.formatTimePair(it.startScheduled ?? it.startTime, it.startDelayed ?? it.startTime, Boolean(it.startDelayed));
    const endPair = this.formatTimePair(it.endScheduled ?? it.endTime, it.endDelayed ?? it.endTime, Boolean(it.endDelayed));

    const firstTransit = it.legs.find((l) => !NON_TRANSIT_MODES.has((l.mode ?? '').toUpperCase()));
    const alerts = new Set<string>();
    const legs: LegView[] = [];
    let lastTransitEnd: string | null = null;

    it.legs.forEach((leg, legIdx) => {
      const isWalk = NON_TRANSIT_MODES.has((leg.mode ?? '').toUpperCase());
      for (const a of (leg.alerts ?? []) as Alert[]) {
        const k = `${a.header ?? ''}|${a.description ?? ''}`;
        if (k && k !== '|') {
          alerts.add(k);
        }
      }
      const sPair = this.formatTimePair(leg.startScheduled ?? leg.startTime, leg.startDelayed ?? leg.startTime, Boolean(leg.startDelayed));
      const ePair = this.formatTimePair(leg.endScheduled ?? leg.endTime, leg.endDelayed ?? leg.endTime, Boolean(leg.endDelayed));
      let waitMinutesBefore = 0;
      if (!isWalk && lastTransitEnd) {
        waitMinutesBefore = this.computeMinutesBetween(lastTransitEnd, leg.startDelayed ?? leg.startTime);
      }
      if (!isWalk) {
        lastTransitEnd = leg.endDelayed ?? leg.endTime;
      }

      const routeStops: Via[] = isWalk
        ? []
        : [
            { ...leg.from, role: 'origin' },
            ...(leg.intermediateStops ?? []).map((mid) => ({ ...mid, role: 'via' })),
            { ...leg.to, role: 'destination' },
          ];

      legs.push({
        leg,
        isWalk,
        startScheduled: sPair.scheduled,
        startActual: sPair.actual,
        startIsDelayed: sPair.isDelayed,
        endScheduled: ePair.scheduled,
        endActual: ePair.actual,
        endIsDelayed: ePair.isDelayed,
        durationLabel: this.formatDuration(leg.duration),
        distanceLabel: leg.distance && leg.distance > 0 ? `${Math.round(leg.distance)} m` : '',
        fromSlug: slugifyPlace(leg.from.place ?? ''),
        toSlug: slugifyPlace(leg.to.place ?? ''),
        waitMinutesBefore,
        routeStops,
        intermediateCount: leg.intermediateStops?.length ?? 0,
        expandKey: `${key}|${legIdx}`,
      });
    });

    return {
      key,
      itinerary: it,
      dayDivider,
      startScheduled: startPair.scheduled,
      startActual: startPair.actual,
      startIsDelayed: startPair.isDelayed,
      endScheduled: endPair.scheduled,
      endActual: endPair.actual,
      endIsDelayed: endPair.isDelayed,
      durationLabel: this.formatDuration(it.duration),
      transfersLabel:
        it.transfers === 0
          ? 'Direkt'
          : it.transfers === 1
            ? '1 Umstieg'
            : `${it.transfers} Umstiege`,
      departurePlatform: firstTransit?.from.platform ?? '',
      departurePlatformSchedule: firstTransit?.from.platformSchedule ?? '',
      alertCount: alerts.size,
      legs,
    };
  }

  private formatTimePair(
    schedRaw: string,
    actualRaw: string,
    hasDelayFlag: boolean,
  ): { scheduled: string; actual: string; isDelayed: boolean } {
    const scheduled = this.formatTime(schedRaw);
    const actual = this.formatTime(actualRaw);
    const isDelayed = hasDelayFlag && Boolean(scheduled && actual && scheduled !== actual);
    return { scheduled: scheduled || actual, actual: actual || scheduled, isDelayed };
  }

  private formatTime(value?: string): string {
    if (!value) {
      return '';
    }
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) {
      return '';
    }
    return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }

  private formatDuration(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return '–';
    }
    const totalMins = Math.round(seconds / 60);
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (hours === 0) {
      return `${mins} Min.`;
    }
    if (mins === 0) {
      return `${hours} Std.`;
    }
    return `${hours} Std. ${mins} Min.`;
  }

  private computeMinutesBetween(startIso: string, endIso: string): number {
    const s = new Date(startIso).getTime();
    const e = new Date(endIso).getTime();
    if (Number.isNaN(s) || Number.isNaN(e)) {
      return 0;
    }
    const mins = Math.round((e - s) / 60000);
    return mins > 0 ? mins : 0;
  }

  private extractError(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      const apiErr = (err.error as { error?: unknown } | null)?.error;
      if (typeof apiErr === 'string' && apiErr.trim()) {
        return apiErr.trim();
      }
      if (err.status === 404) {
        return 'Start- oder Zielbahnhof wurde nicht gefunden.';
      }
      if (err.status === 400) {
        return 'Ungültige Eingabe. Bitte überprüfe Bahnhöfe und Zeitpunkt.';
      }
    }
    return 'Routenplanung ist aktuell nicht erreichbar.';
  }
}
