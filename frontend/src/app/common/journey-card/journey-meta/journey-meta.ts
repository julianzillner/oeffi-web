import { Component, input } from '@angular/core';
import { TrainDisplay } from '../../train-display/train-display';

@Component({
  imports: [TrainDisplay],
  selector: 'app-journey-meta',
  styleUrl: './journey-meta.scss',
  templateUrl: './journey-meta.html',
})
export class JourneyMeta {
  public category = input('undefined');
  public line = input.required<string>();
  public agencyName = input('');
  public cancelled = input(false);
  public platform = input<string>();
  public platformSchedule = input<string>();
}
