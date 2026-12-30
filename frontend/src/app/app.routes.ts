import { Routes } from '@angular/router';
import { Data } from './data/data';
import { Home } from './home/home';
import { Info } from './info/info';
import { RoutePlanner } from './route-planner/route-planner';
import { TripLive } from './trip-live/trip-live';

export const routes: Routes = [
  { path: 'info', component: Info },
  { path: 'route', component: RoutePlanner, title: 'Routenplaner · Öffi Web' },
  { path: 'trip', component: TripLive, title: 'Live-Fahrt · Öffi Web' },
  { path: ':place', component: Data },
  { path: '', component: Home, title: 'Öffi Web' },
];
