import { Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TrainDisplay } from '../../train-display/train-display';

@Component({
  imports: [MatIconModule, TrainDisplay],
  selector: 'app-journey-meta',
  styleUrl: './journey-meta.scss',
  templateUrl: './journey-meta.html',
})
export class JourneyMeta {
  public category = input('undefined');
  public line = input.required<string>();
  public cancelled = input(false);
  public onDemand = input(false);
}
