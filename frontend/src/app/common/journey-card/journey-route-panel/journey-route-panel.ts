import { Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Via } from '../../../api';
import { Route } from '../../route/route';

@Component({
  imports: [MatButtonModule, MatIconModule, Route],
  selector: 'app-journey-route-panel',
  styleUrl: './journey-route-panel.scss',
  templateUrl: './journey-route-panel.html',
})
export class JourneyRoutePanel {
  public via = input.required<Via[]>();
  public mode = input<'arrival' | 'departure'>('departure');
  public expanded = input(false);
  public toggled = output<void>();
}
