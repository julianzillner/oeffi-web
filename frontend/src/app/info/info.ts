import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { Api, SiteInfo } from '../api';

@Component({
  imports: [],
  selector: 'app-info',
  styleUrl: './info.scss',
  templateUrl: './info.html',
})
export class Info implements OnInit {
  private api = inject(Api, { optional: true });
  private destroyRef = inject(DestroyRef);

  public siteInfo = signal<SiteInfo>({});

  ngOnInit(): void {
    this.api
      ?.getSiteInfo()
      .pipe(
        catchError(() => of({})),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((info) => this.siteInfo.set(info));
  }
}
