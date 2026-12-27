import { Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PopCity } from '../../api';
import { MatIconModule } from '@angular/material/icon';

@Component({
  imports: [RouterLink, MatIconModule],
  selector: 'app-popular-city',
  styleUrl: './popular-city.scss',
  templateUrl: './popular-city.html',
})
export class PopularCity {
  @Input({ required: true }) city!: PopCity;
}

