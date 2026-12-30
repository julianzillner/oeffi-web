import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { catchError, of } from 'rxjs';
import { Alert, Api, JourneyEntry, TripDetails, Via } from '../../api';
import { hasTrainCategoryInfo, InfoByTrainCategory } from '../info-by-train-category/info-by-train-category';
import { JourneyAlerts } from './journey-alerts/journey-alerts';
import { JourneyMeta } from './journey-meta/journey-meta';
import { JourneyRoutePanel } from './journey-route-panel/journey-route-panel';
import { JourneyTime } from './journey-time/journey-time';

@Component({
  imports: [
    RouterLink,
    MatCardModule,
    MatButtonModule,
    MatIconModule,
    InfoByTrainCategory,
    JourneyTime,
    JourneyMeta,
    JourneyAlerts,
    JourneyRoutePanel,
  ],
  selector: 'app-journey-card',
  styleUrl: './journey-card.scss',
  templateUrl: './journey-card.html',
})
export class JourneyCard {
  private api = inject(Api, { optional: true });
  private destroyRef = inject(DestroyRef);

  public item = input.required<JourneyEntry>();
  public mode = input<'arrival' | 'departure'>('departure');

  public activePanel = signal<'route' | 'info' | null>(null);
  public showRoute = computed(() => this.activePanel() === 'route');
  public showInfo = computed(() => this.activePanel() === 'info');
  public hasCategoryInfo = computed(() => hasTrainCategoryInfo(this.item().category));
  public hasOpenPanel = computed(
    () => (this.showRoute() && this.via().length > 0) || this.showInfo(),
  );
  private loadedTrip = signal<TripDetails | null>(null);
  private loadedStops = computed<Via[] | null>(() => this.loadedTrip()?.stops ?? null);
  private loadedTripId = '';

  public headline = computed(() => {
    const dest = this.destination();
    if (!dest) {
      return '';
    }
    return this.mode() === 'arrival' && this.origin() ? this.origin() : dest;
  });

  public title = computed(() => this.item().line || this.item().category);

  public agencyName = computed(() => this.item().agencyName || this.loadedTrip()?.agencyName || '');

  public isOnDemand = computed(() =>
    Boolean(this.item().onDemand || this.via().some((s) => s.onDemand)),
  );

  public alerts = computed<Alert[]>(() => {
    const merged = [...(this.item().alerts ?? []), ...(this.loadedTrip()?.alerts ?? [])];
    const seen = new Set<string>();
    return merged.filter((a) => {
      const key = `${a.header ?? ''}|${a.description ?? ''}`;
      if (!key || key === '|' || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  });

  public via = computed(() => {
    const stops = this.loadedStops() ?? this.item().via ?? [];
    const currentPlace = (this.item().place ?? '').trim().toLowerCase();
    if (!currentPlace || stops.some((s) => s.role === 'current')) {
      return stops;
    }
    return stops.map((s) =>
      s.place.trim().toLowerCase() === currentPlace ? { ...s, role: 'current' } : s,
    );
  });

  public toggleRoute(): void {
    const next = this.activePanel() === 'route' ? null : 'route';
    this.activePanel.set(next);
    if (next === 'route') {
      this.ensureStopsLoaded();
    }
  }

  public toggleInfo(): void {
    const next = this.activePanel() === 'info' ? null : 'info';
    this.activePanel.set(next);
    if (next === 'info' && !this.item().agencyName) {
      this.ensureStopsLoaded();
    }
  }

  public closePanel(): void {
    this.activePanel.set(null);
  }

  private origin = computed(() => this.item().origin?.place ?? '');

  private destination = computed(() => {
    const item = this.item();
    if (this.mode() === 'arrival') {
      return item.destination?.place || item.direction || '';
    }
    return item.direction || item.destination?.place || '';
  });

  private ensureStopsLoaded(): void {
    const tripId = this.item().tripId?.trim();
    if (!tripId || !this.api || this.loadedTripId === tripId) {
      return;
    }
    this.loadedTripId = tripId;
    this.api
      .getTripDetails(tripId)
      .pipe(
        catchError(() => of(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((details) => {
        if (details && this.loadedTripId === tripId) {
          this.loadedTrip.set(details);
        }
      });
  }
}
