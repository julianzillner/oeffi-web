import { Component, input } from '@angular/core';
import { Departure } from '../../api';
import { JourneyCard } from '../../common/journey-card/journey-card';

@Component({
  imports: [JourneyCard],
  selector: 'app-departures',
  templateUrl: './departures.html',
})
export class DeparturesTab {
  public items = input.required<Departure[]>();
  public error = input<string | null>(null);
}
