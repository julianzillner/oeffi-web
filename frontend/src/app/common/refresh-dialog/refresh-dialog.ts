import { Component } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';

@Component({
  imports: [MatDialogModule, MatButtonModule, MatIconModule],
  selector: 'app-refresh-dialog',
  styleUrl: './refresh-dialog.scss',
  templateUrl: './refresh-dialog.html',
})
export class RefreshDialog {}
