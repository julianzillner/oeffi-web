import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatAutocompleteModule, MatAutocompleteSelectedEvent } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Router } from '@angular/router';
import { catchError, debounceTime, distinctUntilChanged, map, of, startWith, switchMap, tap } from 'rxjs';
import { Api, Station } from '../../api';

@Component({
  imports: [
    ReactiveFormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
  ],
  selector: 'app-station-search',
  styleUrl: './station-search.scss',
  templateUrl: './station-search.html',
})
export class StationSearch implements OnInit {
  private api = inject(Api);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  public searchControl = new FormControl<string | Station>('', { nonNullable: true });
  public options = signal<Station[]>([]);
  public isLoading = signal(false);
  public hasSearched = signal(false);
  public searchError = signal<string | null>(null);

  private defaultStations: Station[] = [];
  private lastQuery = '';
  private submitting = false;

  ngOnInit(): void {
    this.api
      .getStations()
      .pipe(
        catchError(() => of({ stations: [] })),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((res) => {
        this.defaultStations = res.stations ?? [];
        if (!this.currentQuery()) {
          this.options.set(this.defaultStations);
        }
      });

    this.searchControl.valueChanges
      .pipe(
        startWith(''),
        map((val) => (typeof val === 'string' ? val : val.name).trim()),
        debounceTime(150),
        distinctUntilChanged(),
        tap(() => {
          this.searchError.set(null);
        }),
        switchMap((query) => {
          this.lastQuery = query;
          if (query.length < 2) {
            this.isLoading.set(false);
            this.hasSearched.set(false);
            return of(this.filterDefaults(query));
          }
          this.isLoading.set(true);
          return this.api.getStations(query).pipe(
            map((res) => {
              this.hasSearched.set(true);
              return res.stations ?? [];
            }),
            catchError(() => {
              this.searchError.set('Suche aktuell nicht erreichbar.');
              this.hasSearched.set(true);
              return of(this.filterDefaults(query));
            }),
            tap(() => this.isLoading.set(false)),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((stations) => this.options.set(stations));
  }

  public displayStation = (value: string | Station | null): string => {
    if (!value) {
      return '';
    }
    return typeof value === 'string' ? value : value.name;
  };

  public onOptionSelected(event: MatAutocompleteSelectedEvent): void {
    const station = event.option.value as Station;
    if (station) {
      this.navigateToStation(station);
    }
  }

  public onSubmit(event?: Event): void {
    event?.preventDefault();
    if (this.submitting) {
      return;
    }

    const raw = this.searchControl.value;
    if (typeof raw !== 'string') {
      this.navigateToStation(raw);
      return;
    }

    const target = raw.trim();
    if (!target) {
      return;
    }

    const existing = this.pickBestOption(target);
    if (existing && this.lastQuery.toLowerCase() === target.toLowerCase()) {
      this.navigateToStation(existing);
      return;
    }

    this.submitting = true;
    this.isLoading.set(true);
    this.searchError.set(null);

    this.api
      .getStations(target)
      .pipe(
        catchError(() => {
          this.searchError.set('Suche aktuell nicht erreichbar.');
          return of({ stations: [] });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((res) => {
        this.submitting = false;
        this.isLoading.set(false);
        this.hasSearched.set(true);
        const stations = res.stations ?? [];
        this.options.set(stations);
        this.lastQuery = target;

        if (stations.length > 0) {
          this.navigateToStation(stations[0]);
        } else if (!this.searchError()) {
          this.searchError.set(`Kein Bahnhof für "${target}" gefunden.`);
        }
      });
  }

  public clear(): void {
    this.searchControl.setValue('');
    this.searchError.set(null);
    this.hasSearched.set(false);
    this.options.set(this.defaultStations);
  }

  private currentQuery(): string {
    const value = this.searchControl.value;
    return (typeof value === 'string' ? value : value.name).trim();
  }

  private filterDefaults(query: string): Station[] {
    if (!query) {
      return this.defaultStations;
    }
    const q = query.toLowerCase();
    return this.defaultStations.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.id.includes(q),
    );
  }

  private pickBestOption(query: string): Station | null {
    const current = this.options();
    if (current.length === 0) {
      return null;
    }
    const q = query.toLowerCase();
    return (
      current.find(
        (s) => s.name.toLowerCase() === q || s.slug.toLowerCase() === q || s.id === q,
      ) ?? current[0]
    );
  }

  private navigateToStation(station: Station): void {
    const routeKey = station.slug?.trim() || station.id?.trim();
    if (!routeKey) {
      return;
    }
    this.searchError.set(null);
    this.router.navigate(['/', routeKey], {
      state: { stationName: station.name },
    });
  }
}
