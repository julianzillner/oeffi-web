import { Component } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatToolbar } from '@angular/material/toolbar';
import { Clock } from '../common/clock/clock';
import { RouterLink } from '@angular/router';

@Component({
  imports: [MatToolbar, MatIconModule, Clock, RouterLink],
  selector: 'app-toolbar',
  styleUrl: './toolbar.scss',
  templateUrl: './toolbar.html',
})
export class Toolbar {}
