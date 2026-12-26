import { Component, input } from '@angular/core';
import { Arrival } from '../../api';
import { JourneyCard } from '../../common/journey-card/journey-card';

@Component({
  imports: [JourneyCard],
  selector: 'app-arrivals',
  templateUrl: './arrivals.html',
})
export class ArrivalsTab {
  public items = input.required<Arrival[]>();
  public error = input<string | null>(null);
}
