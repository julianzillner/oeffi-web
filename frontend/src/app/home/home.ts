import { Component, inject, OnInit, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { PopularCity } from '../common/popular-city/popular-city';
import { Api, PopCity } from '../api';
import { StationSearch } from '../common/station-search/station-search';

@Component({
  imports: [PopularCity, StationSearch, RouterLink, MatIconModule],
  selector: 'app-home',
  styleUrl: './home.scss',
  templateUrl: './home.html',
})
export class Home  implements OnInit {
  private api = inject(Api)
  public allPopularCities = signal<PopCity[]>([] as PopCity[])

  ngOnInit(): void {
    this.loadCities()
  }

  private loadCities() {
    this.api.getPopularCities().subscribe(data => {
      this.allPopularCities.set(data)
    })
  }




}



