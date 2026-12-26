import { Component, computed, input } from '@angular/core';
import { Via } from '../../api';

export interface RouteStopView extends Via {
  scheduledTime: string;
  actualTime: string;
  isDelayed: boolean;
}

@Component({
  imports: [],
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

    return list.map((stop) => {
      const scheduledTime = this.formatTime(stop.timeSchedule ?? stop.time);
      const actualTime = this.formatTime(stop.timeDelayed ?? stop.time);
      const isDelayed = Boolean(stop.timeDelayed && scheduledTime && actualTime && actualTime !== scheduledTime);
      return { ...stop, scheduledTime, actualTime, isDelayed };
    });
  });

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
