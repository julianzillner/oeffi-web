import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute } from '@angular/router';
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
import { Api, Arrival, Departure, TransportFilter } from '../api';
import { RefreshDialog } from '../common/refresh-dialog/refresh-dialog';
import { StationSearch } from '../common/station-search/station-search';
import { ArrivalsTab } from './arrivals/arrivals';
import { DeparturesTab } from './departures/departures';

const REFRESH_PROMPT_DELAY_MS = 2 * 60 * 1000;

@Component({
  imports: [
    MatTabsModule,
    MatButtonToggleModule,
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
  private dialog = inject(MatDialog);
  private document = inject(DOCUMENT);
  private destroyRef = inject(DestroyRef);

  public arrivals = signal<Arrival[]>([]);
  public departures = signal<Departure[]>([]);
  public location = signal<string>('');
  public transport = signal<TransportFilter>('rail');
  public arrivalsError = signal<string | null>(null);
  public departuresError = signal<string | null>(null);

  private transport$ = toObservable(this.transport);

  ngOnInit(): void {
    this.scheduleRefreshPrompt();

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

    combineLatest([place$, this.transport$])
      .pipe(
        tap(() => {
          this.arrivalsError.set(null);
          this.departuresError.set(null);
        }),
        switchMap(([place, transport]) =>
          forkJoin({
            arrivals: this.apiService.getArrivalsBoard(place, transport).pipe(
              catchError(() => {
                this.arrivalsError.set(`Keine Ankünfte für "${this.location()}" gefunden.`);
                return of({ data: { arrivals: [] }, resolvedName: null, resolvedStopId: null });
              }),
            ),
            departures: this.apiService.getDeparturesBoard(place, transport).pipe(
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
        const resolvedName = arrivals.resolvedName || departures.resolvedName;
        if (resolvedName) {
          this.location.set(resolvedName);
          this.titleService.setTitle(resolvedName);
        }
        this.arrivals.set(arrivals.data.arrivals ?? []);
        this.departures.set(departures.data.departures ?? []);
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
