import { Component, computed, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { catchError, of } from 'rxjs';
import { Alert, Api, JourneyEntry, JourneyStop, TripDetails, Via } from '../../api';
import { TrainDisplay } from '../train-display/train-display';
import { Route } from '../route/route';
import { InfoByTrainCategory } from '../info-by-train-category/info-by-train-category';

export interface TimeDisplay {
  scheduled: string;
  actual: string;
  delayMinutes: number;
}

@Component({
  imports: [MatCardModule, MatButtonModule, MatIconModule, TrainDisplay, Route, InfoByTrainCategory],
  selector: 'app-journey-card',
  styleUrl: './journey-card.scss',
  templateUrl: './journey-card.html',
})
export class JourneyCard {
  private api = inject(Api, { optional: true });
  private destroyRef = inject(DestroyRef);

  public item = input.required<JourneyEntry>();
  public mode = input<'arrival' | 'departure'>('departure');

  public showRoute = signal(false);
  private loadedTrip = signal<TripDetails | null>(null);
  private loadedStops = computed<Via[] | null>(() => this.loadedTrip()?.stops ?? null);
  private loadedTripId = '';

  constructor() {
    effect(() => {
      const item = this.item();
      const missingEndpointTime =
        this.mode() === 'arrival'
          ? !(item.origin?.timeSchedule || item.origin?.time)
          : !(item.destination?.timeSchedule || item.destination?.time);

      if (missingEndpointTime) {
        this.ensureStopsLoaded();
      }
    });
  }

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
    const nextOpen = !this.showRoute();
    this.showRoute.set(nextOpen);
    if (nextOpen) {
      this.ensureStopsLoaded();
    }
  }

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

  public title = computed(() => this.item().line || this.item().category);

  public agencyName = computed(() => this.item().agencyName || this.loadedTrip()?.agencyName || '');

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

  public durationLabel = computed(() => {
    const item = this.item();
    const stops = this.loadedStops();
    const depSource =
      this.mode() === 'arrival'
        ? item.origin?.timeSchedule || item.origin?.time
          ? item.origin
          : stops?.[0]
        : item;
    const arrSource =
      this.mode() === 'arrival'
        ? item
        : item.destination?.timeSchedule || item.destination?.time
          ? item.destination
          : stops && stops.length > 0
            ? stops[stops.length - 1]
            : undefined;
    const startRaw = depSource?.timeDelayed ?? depSource?.time ?? depSource?.timeSchedule;
    const endRaw = arrSource?.timeDelayed ?? arrSource?.time ?? arrSource?.timeSchedule;
    if (!startRaw || !endRaw) {
      return '';
    }
    const mins = Math.round((new Date(endRaw).getTime() - new Date(startRaw).getTime()) / 60000);
    if (!Number.isFinite(mins) || mins <= 0) {
      return '';
    }
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) {
      return `${m} Min.`;
    }
    return m === 0 ? `${h} Std.` : `${h} Std. ${m} Min.`;
  });

  public origin = computed(() => this.item().origin?.place ?? '');

  public destination = computed(() => {
    const item = this.item();
    if (this.mode() === 'arrival') {
      return item.destination?.place || item.direction || '';
    }
    return item.direction || item.destination?.place || '';
  });

  public scheduledTime = computed(() => this.buildTimeDisplay(this.item()).scheduled);

  public actualTime = computed(() => this.buildTimeDisplay(this.item()).actual);

  public delayMinutes = computed(() => this.buildTimeDisplay(this.item()).delayMinutes);

  public departureDisplay = computed<TimeDisplay>(() => {
    const item = this.item();
    if (this.mode() === 'arrival') {
      const origin = item.origin?.timeSchedule || item.origin?.time ? item.origin : this.loadedStops()?.[0];
      return this.buildTimeDisplay(origin);
    }
    return this.buildTimeDisplay(item);
  });

  public arrivalDisplay = computed<TimeDisplay>(() => {
    const item = this.item();
    if (this.mode() === 'arrival') {
      return this.buildTimeDisplay(item);
    }
    const stops = this.loadedStops();
    const destination =
      item.destination?.timeSchedule || item.destination?.time
        ? item.destination
        : stops && stops.length > 0
          ? stops[stops.length - 1]
          : undefined;
    return this.buildTimeDisplay(destination);
  });

  public hasTimeRow = computed(
    () =>
      Boolean(
        this.departureDisplay().scheduled ||
          this.arrivalDisplay().scheduled ||
          this.scheduledTime(),
      ),
  );

  private buildTimeDisplay(
    source?: Pick<JourneyEntry, 'timeSchedule' | 'time' | 'timeDelayed'> | JourneyStop,
  ): TimeDisplay {
    if (!source) {
      return { scheduled: '', actual: '', delayMinutes: 0 };
    }
    const scheduled = this.formatTime(source.timeSchedule ?? source.time);
    const actual = this.formatTime(source.timeDelayed ?? source.time);
    const planned = source.timeSchedule;
    const effective = source.timeDelayed ?? source.time;
    let delayMinutes = 0;
    if (planned && effective) {
      const diff = Math.round((new Date(effective).getTime() - new Date(planned).getTime()) / 60000);
      delayMinutes = Number.isFinite(diff) && diff > 0 ? diff : 0;
    }
    return { scheduled, actual, delayMinutes };
  }

  private formatTime(value?: string): string {
    if (!value) {
      return '';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return '';
    }
    return date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }
}
