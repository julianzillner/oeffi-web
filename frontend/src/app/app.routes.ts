import { Routes } from '@angular/router';
import { Data } from './data/data';
import { Home } from './home/home';
import { Info } from './info/info';
import { RoutePlanner } from './route-planner/route-planner';

export const routes: Routes = [
  { path: 'info', component: Info },
  { path: 'route', component: RoutePlanner, title: 'Routenplaner · Öffi Web' },
  { path: ':place', component: Data },
  { path: '', component: Home, title: 'Öffi Web' },
];
