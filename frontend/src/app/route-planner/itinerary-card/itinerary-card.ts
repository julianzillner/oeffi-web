import { Component, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { Itinerary, PlanLeg, Via } from '../../api';
import { JourneyAlerts } from '../../common/journey-card/journey-alerts/journey-alerts';
import { Route } from '../../common/route/route';
import { TrainDisplay } from '../../common/train-display/train-display';

export interface LegView {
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

export interface ItineraryView {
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

@Component({
  imports: [RouterLink, MatIconModule, TrainDisplay, JourneyAlerts, Route],
  selector: 'app-itinerary-card',
  styleUrl: './itinerary-card.scss',
  templateUrl: './itinerary-card.html',
})
export class ItineraryCard {
  public view = input.required<ItineraryView>();
  public expanded = input(false);
  public toggled = output<void>();

  private openLegs = signal<Record<string, boolean>>({});

  public toggleLegStops(expandKey: string, event: Event): void {
    event.stopPropagation();
    this.openLegs.update((state) => ({ ...state, [expandKey]: !state[expandKey] }));
  }

  public isLegStopsOpen(expandKey: string): boolean {
    return Boolean(this.openLegs()[expandKey]);
  }
}
