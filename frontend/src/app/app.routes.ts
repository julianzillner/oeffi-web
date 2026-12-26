import { Routes } from '@angular/router';
import { Data } from './data/data';
import { Home } from './home/home';
import { Info } from './info/info';

export const routes: Routes = [
  {path: 'info', component: Info},
  { path: ':place', component: Data },
  {path: '', component: Home, title: 'Oeffi Web'},
];
