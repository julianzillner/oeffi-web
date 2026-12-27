import { Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

export interface TimeDisplay {
  scheduled: string;
  actual: string;
  delayMinutes: number;
}

@Component({
  imports: [MatIconModule, MatTooltipModule],
  selector: 'app-journey-time',
  styleUrl: './journey-time.scss',
  templateUrl: './journey-time.html',
})
export class JourneyTime {
  public timeSchedule = input<string>();
  public time = input<string>();
  public timeDelayed = input<string>();
  public realTime = input(false);
  public mode = input<'arrival' | 'departure'>('departure');

  public label = computed(() => (this.mode() === 'arrival' ? 'Ankunft' : 'Abfahrt'));

  public display = computed<TimeDisplay>(() => {
    const scheduledRaw = this.timeSchedule() ?? this.time();
    const actualRaw = this.timeDelayed() ?? this.time();
    const scheduled = this.formatTime(scheduledRaw);
    const actual = this.formatTime(actualRaw);
    let delayMinutes = 0;
    if (this.timeSchedule() && actualRaw) {
      const diff = Math.round(
        (new Date(actualRaw).getTime() - new Date(this.timeSchedule()!).getTime()) / 60000,
      );
      delayMinutes = Number.isFinite(diff) && diff > 0 ? diff : 0;
    }
    return { scheduled, actual, delayMinutes };
  });

  public hasTime = computed(() => Boolean(this.display().scheduled));

  public punctualTooltip = computed(() => {
    const noun = this.mode() === 'arrival' ? 'Ankunft' : 'Abfahrt';
    return this.realTime()
      ? `Pünktliche ${noun} (Echtzeitdaten)`
      : `Planmäßige ${noun} (keine Echtzeitdaten)`;
  });

  public delayedTooltip = computed(() => {
    const t = this.display();
    const noun = this.mode() === 'arrival' ? 'Ankunft' : 'Abfahrt';
    return `Planmäßige ${noun}: ${t.scheduled} Uhr · Voraussichtlich: ${t.actual} Uhr (+${t.delayMinutes} Min.)`;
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
