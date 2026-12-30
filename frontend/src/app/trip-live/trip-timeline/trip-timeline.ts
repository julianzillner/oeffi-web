import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LiveStopView } from '../trip-live';

@Component({
  imports: [RouterLink],
  selector: 'app-trip-timeline',
  styleUrl: './trip-timeline.scss',
  templateUrl: './trip-timeline.html',
})
export class TripTimeline {
  public stops = input.required<LiveStopView[]>();
}
