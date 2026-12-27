import { Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

@Component({
  imports: [MatIconModule],
  selector: 'app-day-divider',
  styleUrl: './day-divider.scss',
  templateUrl: './day-divider.html',
})
export class DayDivider {
  public label = input.required<string>();
}
