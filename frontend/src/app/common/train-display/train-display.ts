import { Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

@Component({
  imports: [MatIconModule],
  selector: 'app-train-display',
  styleUrl: './train-display.scss',
  templateUrl: './train-display.html',
})
export class TrainDisplay {
    public trainLine = input.required<string>();
    public trainCategory = input.required<string>();
}
