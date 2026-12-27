import { Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Alert } from '../../../api';

@Component({
  imports: [MatIconModule],
  selector: 'app-journey-alerts',
  styleUrl: './journey-alerts.scss',
  templateUrl: './journey-alerts.html',
})
export class JourneyAlerts {
  public alerts = input<Alert[]>([]);
}
