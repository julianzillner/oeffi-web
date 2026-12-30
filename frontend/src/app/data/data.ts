import { DOCUMENT } from '@angular/common';
import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTabsModule } from '@angular/material/tabs';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import {
  catchError,
  combineLatest,
  distinctUntilChanged,
  filter,
  forkJoin,
  map,
  of,
  switchMap,
  tap,
  timer,
} from 'rxjs';
import {
  Api,
  Arrival,
  Departure,
  isTransportFilter,
  TRANSPORT_FILTER_OPTIONS,
  TransportFilter,
} from '../api';
import { RefreshDialog } from '../common/refresh-dialog/refresh-dialog';
import { StationSearch } from '../common/station-search/station-search';
import { ArrivalsTab } from './arrivals/arrivals';
import { DeparturesTab } from './departures/departures';

const REFRESH_PROMPT_DELAY_MS = 5 * 60 * 1000;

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

@Component({
  imports: [
    MatTabsModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    ArrivalsTab,
    DeparturesTab,
    MatIconModule,
    StationSearch,
  ],
  selector: 'app-data',
  styleUrl: './data.scss',
  templateUrl: './data.html',
})
export class Data implements OnInit {
  private apiService = inject(Api);
  private titleService = inject(Title);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private dialog = inject(MatDialog);
  private document = inject(DOCUMENT);
  private destroyRef = inject(DestroyRef);

  public arrivals = signal<Arrival[]>([]);
  public departures = signal<Departure[]>([]);
  public location = signal<string>('');
  public transport = signal<TransportFilter>('rail');
  public readonly transportOptions = TRANSPORT_FILTER_OPTIONS;
  public selectedTime = signal<Date | null>(null); // null = live "Jetzt"
  public isLoading = signal(false);
  public arrivalsError = signal<string | null>(null);
  public departuresError = signal<string | null>(null);

  public dateInputValue = computed(() => toLocalDateInput(this.selectedTime() ?? new Date()));
  public timeInputValue = computed(() => toLocalTimeInput(this.selectedTime() ?? new Date()));
  public isCustomTime = computed(() => this.selectedTime() !== null);
  public selectedTimeLabel = computed(() => {
    const t = this.selectedTime();
    if (!t) return '';
    return t.toLocaleString('de-DE', {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  });

  private transport$ = toObservable(this.transport);
  private selectedTimeIso$ = toObservable(
    computed(() => this.selectedTime()?.toISOString() ?? null),
  );

  ngOnInit(): void {
    this.scheduleRefreshPrompt();

    const rawInitTransport = this.route.snapshot.queryParamMap.get('transport');
    if (isTransportFilter(rawInitTransport)) {
      this.transport.set(rawInitTransport);
    }

    const rawInitTime = this.route.snapshot.queryParamMap.get('time');
    if (rawInitTime) {
      const parsed = new Date(rawInitTime);
      if (!Number.isNaN(parsed.getTime())) {
        this.selectedTime.set(parsed);
      }
    }

    const place$ = this.route.paramMap.pipe(
      map((params) => (params.get('place') ?? '').trim()),
      filter((place) => place.length > 0),
      distinctUntilChanged(),
      tap((place) => {
        const stateName = this.readStateStationName();
        const initialLabel = stateName || place;
        this.location.set(initialLabel);
        this.titleService.setTitle(initialLabel);
      }),
    );

    combineLatest([place$, this.transport$, this.selectedTimeIso$])
      .pipe(
        tap(([, transport, timeIso]) => {
          this.arrivalsError.set(null);
          this.departuresError.set(null);
          this.isLoading.set(true);
          this.syncQueryParams(transport, timeIso);
        }),
        switchMap(([place, transport, timeIso]) =>
          forkJoin({
            arrivals: this.apiService.getArrivalsBoard(place, transport, timeIso ?? undefined).pipe(
              catchError(() => {
                this.arrivalsError.set(`Keine Ankünfte für "${this.location()}" gefunden.`);
                return of({ data: { arrivals: [] }, resolvedName: null, resolvedStopId: null });
              }),
            ),
            departures: this.apiService.getDeparturesBoard(place, transport, timeIso ?? undefined).pipe(
              catchError(() => {
                this.departuresError.set(`Keine Abfahrten für "${this.location()}" gefunden.`);
                return of({ data: { departures: [] }, resolvedName: null, resolvedStopId: null });
              }),
            ),
          }),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ arrivals, departures }) => {
        this.isLoading.set(false);
        const resolvedName = arrivals.resolvedName || departures.resolvedName;
        if (resolvedName) {
          this.location.set(resolvedName);
          this.titleService.setTitle(resolvedName);
        }
        this.arrivals.set(arrivals.data.arrivals ?? []);
        this.departures.set(departures.data.departures ?? []);
      });
  }

  public shiftTime(hours: number): void {
    const base = this.selectedTime() ? new Date(this.selectedTime()!.getTime()) : new Date();
    base.setMinutes(base.getMinutes() + Math.round(hours * 60));
    this.selectedTime.set(base);
  }

  public resetToNow(): void {
    this.selectedTime.set(null);
  }

  public onDateInput(dateStr: string): void {
    this.applyDateTimeInput(dateStr, this.timeInputValue());
  }

  public onTimeInput(timeStr: string): void {
    this.applyDateTimeInput(this.dateInputValue(), timeStr);
  }

  private applyDateTimeInput(dateStr: string, timeStr: string): void {
    const d = dateStr.trim();
    const t = timeStr.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{2}:\d{2}$/.test(t)) {
      return;
    }
    const parsed = new Date(`${d}T${t}:00`);
    if (!Number.isNaN(parsed.getTime())) {
      this.selectedTime.set(parsed);
    }
  }

  private syncQueryParams(transport: TransportFilter, timeIso: string | null): void {
    const q = this.route.snapshot.queryParamMap;
    const nextTransport = transport === 'rail' ? null : transport;
    if ((q.get('time') ?? null) === timeIso && (q.get('transport') ?? null) === nextTransport) {
      return;
    }
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { time: timeIso, transport: nextTransport },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private readStateStationName(): string | null {
    const state = this.document.defaultView?.history?.state as { stationName?: unknown } | null;
    return typeof state?.stationName === 'string' && state.stationName.trim()
      ? state.stationName.trim()
      : null;
  }

  private scheduleRefreshPrompt(): void {
    let dialogRef: MatDialogRef<RefreshDialog, boolean> | undefined;

    this.destroyRef.onDestroy(() => {
      dialogRef?.close();
    });

    timer(REFRESH_PROMPT_DELAY_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        dialogRef = this.dialog.open<RefreshDialog, void, boolean>(RefreshDialog, {
          autoFocus: 'dialog',
        });

        dialogRef
          .afterClosed()
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe((shouldRefresh) => {
            if (shouldRefresh) {
              this.reloadPage();
            }
          });
      });
  }

  protected reloadPage(): void {
    this.document.defaultView?.location.reload();
  }
}
