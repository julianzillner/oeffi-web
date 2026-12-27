import { Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

const CATEGORIES_WITH_INFO = new Set(['ICE']);

export function hasTrainCategoryInfo(category?: string): boolean {
  return CATEGORIES_WITH_INFO.has((category ?? '').trim());
}

@Component({
  imports: [MatIconModule, MatTooltipModule],
  selector: 'app-info-by-train-category',
  styleUrl: './info-by-train-category.scss',
  templateUrl: './info-by-train-category.html',
})
export class InfoByTrainCategory {
  public trainCategory = input.required<string>();
}
