import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { catchError, of } from 'rxjs';
import { Alert, Api, JourneyEntry, TripDetails, Via } from '../../api';
import { TrainDisplay } from '../train-display/train-display';
import { Route } from '../route/route';
import { InfoByTrainCategory } from '../info-by-train-category/info-by-train-category';
import { MatTooltipModule } from '@angular/material/tooltip';

export interface TimeDisplay {
  scheduled: string;
  actual: string;
  delayMinutes: number;
}

@Component({
  imports: [MatCardModule, MatButtonModule, MatIconModule, TrainDisplay, Route, InfoByTrainCategory, MatTooltipModule],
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

  public origin = computed(() => this.item().origin?.place ?? '');

  public destination = computed(() => {
    const item = this.item();
    if (this.mode() === 'arrival') {
      return item.destination?.place || item.direction || '';
    }
    return item.direction || item.destination?.place || '';
  });

  public timeLabel = computed(() => (this.mode() === 'arrival' ? 'Ankunft' : 'Abfahrt'));

  public primaryTime = computed<TimeDisplay>(() => this.buildTimeDisplay(this.item()));

  public hasTime = computed(() => Boolean(this.primaryTime().scheduled));

  public punctualTooltip = computed(() => {
    const noun = this.mode() === 'arrival' ? 'Ankunft' : 'Abfahrt';
    return this.item().realTime
      ? `Pünktliche ${noun} (Echtzeitdaten)`
      : `Planmäßige ${noun} (keine Echtzeitdaten)`;
  });

  public delayedTooltip = computed(() => {
    const t = this.primaryTime();
    const noun = this.mode() === 'arrival' ? 'Ankunft' : 'Abfahrt';
    return `Planmäßige ${noun}: ${t.scheduled} Uhr · Voraussichtlich: ${t.actual} Uhr (+${t.delayMinutes} Min.)`;
  });

  private buildTimeDisplay(
    source?: Pick<JourneyEntry, 'timeSchedule' | 'time' | 'timeDelayed'>,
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
