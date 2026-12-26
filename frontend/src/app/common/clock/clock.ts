import { AsyncPipe } from '@angular/common';
import { Component } from '@angular/core';
import { interval, map, startWith } from 'rxjs';

@Component({
  imports: [AsyncPipe],
  selector: 'app-clock',
  styleUrl: './clock.scss',
  templateUrl: './clock.html',
})
export class Clock {
    time$ = interval(1000).pipe(
    startWith(0), 
    map(() => new Date().toLocaleTimeString('de-DE'))
  );
}
