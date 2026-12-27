import { Component, computed, input } from '@angular/core';
import { Departure } from '../../api';
import { formatDayLabel, getLocalDayKey } from '../../common/date-label';
import { DayDivider } from '../../common/day-divider/day-divider';
import { JourneyCard } from '../../common/journey-card/journey-card';

@Component({
  imports: [JourneyCard, DayDivider],
  selector: 'app-departures',
  templateUrl: './departures.html',
})
export class DeparturesTab {
  public items = input.required<Departure[]>();
  public error = input<string | null>(null);

  public rows = computed(() => {
    const todayKey = getLocalDayKey(new Date().toISOString());
    let prevKey = todayKey;
    return this.items().map((item) => {
      const ts = item.timeDelayed ?? item.time ?? item.timeSchedule;
      const dayKey = getLocalDayKey(ts);
      let dayDivider = '';
      if (dayKey && dayKey !== prevKey) {
        dayDivider = formatDayLabel(ts);
        prevKey = dayKey;
      } else if (dayKey) {
        prevKey = dayKey;
      }
      return { item, dayDivider };
    });
  });
}
