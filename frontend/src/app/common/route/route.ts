import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Via } from '../../api';
import { formatDayLabel, getLocalDayKey } from '../date-label';

export interface RouteTimeSlot {
  kind?: 'an' | 'ab';
  scheduled: string;
  actual: string;
  isDelayed: boolean;
}

export interface RouteStopView extends Via {
  scheduledTime: string;
  actualTime: string;
  isDelayed: boolean;
  timeSlots: RouteTimeSlot[];
  dwellMinutes: number;
  slug: string;
  dayDivider: string;
}

@Component({
  imports: [RouterLink],
  selector: 'app-route',
  styleUrl: './route.scss',
  templateUrl: './route.html',
})
export class Route {
  public via = input.required<Via[]>();
  public mode = input<'arrival' | 'departure'>('departure');

  public orderedVia = computed<RouteStopView[]>(() => {
    const list = [...this.via()];
    if (list.length > 1) {
      const originIdx = list.findIndex((s) => s.role === 'origin');
      const currentIdx = list.findIndex((s) => s.role === 'current');
      const destIdx = list.findIndex((s) => s.role === 'destination');

      if (originIdx !== -1 && currentIdx !== -1 && originIdx > currentIdx) {
        list.reverse();
      } else if (currentIdx !== -1 && destIdx !== -1 && currentIdx > destIdx) {
        list.reverse();
      } else if (originIdx !== -1 && destIdx !== -1 && originIdx > destIdx) {
        list.reverse();
      } else if (
        this.mode() === 'arrival' &&
        (originIdx === list.length - 1 || currentIdx === 0)
      ) {
        list.reverse();
      } else if (
        this.mode() === 'departure' &&
        (destIdx === 0 || (currentIdx === list.length - 1 && originIdx === -1))
      ) {
        list.reverse();
      }
    }

    let prevDayKey = '';
    return list.map((stop, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === list.length - 1;
      const primaryTs =
        stop.arrivalDelayed ??
        stop.arrival ??
        stop.arrivalSchedule ??
        stop.departureDelayed ??
        stop.departure ??
        stop.departureSchedule ??
        stop.timeDelayed ??
        stop.time ??
        stop.timeSchedule;
      const dayKey = getLocalDayKey(primaryTs);
      let dayDivider = '';
      if (idx > 0 && dayKey && prevDayKey && dayKey !== prevDayKey) {
        dayDivider = formatDayLabel(primaryTs);
      }
      if (dayKey) {
        prevDayKey = dayKey;
      }
      const legacy = this.buildTimeSlot(stop.timeSchedule, stop.time, stop.timeDelayed);
      const arrival = this.buildTimeSlot(
        stop.arrivalSchedule,
        stop.arrival,
        stop.arrivalDelayed,
        'an',
      );
      const departure = this.buildTimeSlot(
        stop.departureSchedule,
        stop.departure,
        stop.departureDelayed,
        'ab',
      );

      const timeSlots: RouteTimeSlot[] = [];
      let dwellMinutes = 0;
      if (stop.role === 'origin' || (isFirst && list.length > 1)) {
        if (departure) {
          timeSlots.push(departure);
        } else if (arrival) {
          timeSlots.push(arrival);
        }
      } else if (stop.role === 'destination' || (isLast && list.length > 1)) {
        if (arrival) {
          timeSlots.push(arrival);
        } else if (departure) {
          timeSlots.push(departure);
        }
      } else {
        if (arrival) {
          timeSlots.push(arrival);
        }
        if (departure) {
          timeSlots.push(departure);
        }
        dwellMinutes = this.computeDwellMinutes(stop);
      }

      if (timeSlots.length === 0 && legacy) {
        timeSlots.push(legacy);
      }

      return {
        ...stop,
        scheduledTime: legacy?.scheduled ?? '',
        actualTime: legacy?.actual ?? '',
        isDelayed: legacy?.isDelayed ?? false,
        timeSlots,
        dwellMinutes,
        slug: this.slugifyPlace(stop.place),
        dayDivider,
      };
    });
  });

  private computeDwellMinutes(stop: Via): number {
    const arr = stop.arrivalDelayed ?? stop.arrival ?? stop.arrivalSchedule;
    const dep = stop.departureDelayed ?? stop.departure ?? stop.departureSchedule;
    if (!arr || !dep) {
      return 0;
    }
    const mins = Math.round((new Date(dep).getTime() - new Date(arr).getTime()) / 60000);
    return Number.isFinite(mins) && mins > 0 ? mins : 0;
  }

  private slugifyPlace(name: string): string {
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

  private buildTimeSlot(
    schedule?: string,
    effective?: string,
    delayed?: string,
    kind?: 'an' | 'ab',
  ): RouteTimeSlot | null {
    const scheduled = this.formatTime(schedule ?? effective);
    const actual = this.formatTime(delayed ?? effective);
    if (!scheduled && !actual) {
      return null;
    }
    const isDelayed = Boolean(delayed && scheduled && actual && actual !== scheduled);
    return {
      kind,
      scheduled: scheduled || actual,
      actual,
      isDelayed,
    };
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
