import { Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

@Component({
  imports: [MatIconModule],
  selector: 'app-info-by-train-category',
  styleUrl: './info-by-train-category.scss',
  templateUrl: './info-by-train-category.html',
})
export class InfoByTrainCategory {
    public trainCategory = input.required<string>();
}
