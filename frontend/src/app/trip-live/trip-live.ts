import { DOCUMENT } from '@angular/common';
import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, interval, map, of, Subject, switchMap, tap } from 'rxjs';
import { Api, TripDetails, Via } from '../api';
import { formatDayLabel, getLocalDayKey } from '../common/date-label';
import { JourneyAlerts } from '../common/journey-card/journey-alerts/journey-alerts';
import { TrainDisplay } from '../common/train-display/train-display';
import { TripTimeline } from './trip-timeline/trip-timeline';

export type TripPhase = 'before' | 'at_stop' | 'in_transit' | 'finished' | 'unknown';
export type StopStatus = 'passed' | 'current' | 'next' | 'upcoming' | 'cancelled';

export interface LiveStopView {
  stop: Via;
  index: number;
  status: StopStatus;
  slug: string;
  dayDivider: string;
  arrSched: string;
  arrActual: string;
  arrDelayed: boolean;
  depSched: string;
  depActual: string;
  depDelayed: boolean;
  arrMs: number | null;
  depMs: number | null;
  arrSchedMs: number | null;
  depSchedMs: number | null;
  dwellMinutes: number;
  segmentPercent: number;
}

export interface LiveSummary {
  phase: TripPhase;
  headline: string;
  subline: string;
  prevStop: LiveStopView | null;
  focusStop: LiveStopView | null;
  nextStop: LiveStopView | null;
  destinationStop: LiveStopView | null;
  segmentPercent: number;
  overallPercent: number;
  completedStops: number;
  totalStops: number;
  delayMinutes: number;
  remainingLabel: string;
  etaLabel: string;
}

function parseMs(iso?: string): number | null {
  if (!iso) {
    return null;
  }
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function formatClock(iso?: string): string {
  if (!iso) {
    return '';
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

function formatMinutesLabel(mins: number): string {
  if (mins <= 0) {
    return 'Jetzt';
  }
  if (mins < 60) {
    return `${mins} Min.`;
  }
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h} Std.` : `${h} Std. ${m} Min.`;
}

function slugifyPlace(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ß/g, 'ss')
    .replace(/[-–()/.,]+/g, ' ')
    .replace(/\bhauptbahnhof\b/g, 'hbf')
    .replace(/\bbahnhof\b/g, 'bf')
    .trim()
    .replace(/\s+/g, '-');
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

@Component({
  imports: [RouterLink, MatButtonModule, MatIconModule, MatProgressSpinnerModule, TrainDisplay, JourneyAlerts, TripTimeline],
  selector: 'app-trip-live',
  styleUrl: './trip-live.scss',
  templateUrl: './trip-live.html',
})
export class TripLive implements OnInit {
  private api = inject(Api);
  private route = inject(ActivatedRoute);
  private titleService = inject(Title);
  private document = inject(DOCUMENT);
  private destroyRef = inject(DestroyRef);

  public tripId = signal('');
  public details = signal<TripDetails | null>(null);
  public isLoading = signal(false);
  public isRefreshing = signal(false);
  public errorMessage = signal<string | null>(null);
  public autoRefresh = signal(true);
  public shareState = signal<'idle' | 'copied' | 'error'>('idle');
  public nowMs = signal(Date.now());
  public lastUpdated = signal('');

  private fetchTrigger$ = new Subject<{ id: string; refresh: boolean }>();
  private shareResetTimer: ReturnType<typeof setTimeout> | null = null;

  public lineTitle = computed(() => {
    const d = this.details();
    return d?.line || d?.category || 'Zugfahrt';
  });

  public destinationTitle = computed(() => {
    const d = this.details();
    if (d?.direction) {
      return d.direction;
    }
    const stops = d?.stops ?? [];
    return stops.length > 0 ? stops[stops.length - 1].place : '';
  });

  public liveState = computed<{ stops: LiveStopView[]; summary: LiveSummary }>(() => {
    const rawStops = this.details()?.stops ?? [];
    const now = this.nowMs();
    return this.computeLiveState(rawStops, now);
  });

  public stops = computed(() => this.liveState().stops);
  public summary = computed(() => this.liveState().summary);

  ngOnInit(): void {
    this.fetchTrigger$
      .pipe(
        tap(({ refresh }) => {
          this.errorMessage.set(null);
          if (refresh && this.details()) {
            this.isRefreshing.set(true);
          } else {
            this.isLoading.set(true);
          }
        }),
        switchMap(({ id, refresh }) =>
          this.api.getTripDetails(id, refresh).pipe(
            map((res) => ({ ok: true as const, res })),
            catchError(() =>
              of({ ok: false as const, message: 'Live-Fahrtverlauf konnte nicht geladen werden.' }),
            ),
          ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((outcome) => {
        this.isLoading.set(false);
        this.isRefreshing.set(false);
        if (!outcome.ok) {
          this.errorMessage.set(outcome.message);
          return;
        }
        const d = outcome.res;
        this.details.set(d);
        this.nowMs.set(Date.now());
        const updatedDate = new Date(d.updatedAt ?? Date.now());
        this.lastUpdated.set(
          d.archived
            ? updatedDate.toLocaleString('de-DE', {
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
              })
            : updatedDate.toLocaleTimeString('de-DE', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              }),
        );
        const heading = [d.line, d.direction ? `→ ${d.direction}` : ''].filter(Boolean).join(' ');
        if (heading) {
          this.titleService.setTitle(`${heading} · Live · Öffi Web`);
        }
        // Automatically pause polling once a trip is archived or finished
        if (d.archived || this.summary().phase === 'finished') {
          this.autoRefresh.set(false);
        }
      });

    this.route.queryParamMap
      .pipe(
        map((q) => (q.get('tripId') ?? '').trim()),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((id) => {
        this.tripId.set(id);
        this.details.set(null);
        this.errorMessage.set(null);
        if (id) {
          this.fetchTrigger$.next({ id, refresh: false });
        }
      });

    // Smooth local countdown / progress tick every second
    interval(1000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.nowMs.set(Date.now()));

    // Auto-refresh live data from backend every 30s
    interval(30000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        const id = this.tripId();
        if (id && this.autoRefresh() && !this.document.hidden && !this.isRefreshing()) {
          this.fetchTrigger$.next({ id, refresh: true });
        }
      });

    this.destroyRef.onDestroy(() => {
      if (this.shareResetTimer !== null) {
        clearTimeout(this.shareResetTimer);
      }
    });
  }

  public getShareUrl(): string {
    const id = this.tripId().trim();
    const origin = this.document.defaultView?.location.origin ?? '';
    return `${origin}/trip?tripId=${encodeURIComponent(id)}`;
  }

  public async shareTrip(): Promise<void> {
    const url = this.getShareUrl();
    const d = this.details();
    const title = [d?.line, d?.direction ? `→ ${d.direction}` : ''].filter(Boolean).join(' ') || 'Öffi Web Fahrt';
    const win = this.document.defaultView;
    const nav = win?.navigator;

    if (nav && typeof nav.share === 'function') {
      try {
        await nav.share({ title, text: `Live-Fahrt verfolgen: ${title}`, url });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }

    const copied = await this.copyToClipboard(url);
    this.shareState.set(copied ? 'copied' : 'error');
    if (this.shareResetTimer !== null) {
      clearTimeout(this.shareResetTimer);
    }
    this.shareResetTimer = setTimeout(() => this.shareState.set('idle'), 2500);
  }

  private async copyToClipboard(text: string): Promise<boolean> {
    const nav = this.document.defaultView?.navigator;
    if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
      try {
        await nav.clipboard.writeText(text);
        return true;
      } catch {
        // Fallback below
      }
    }
    try {
      const textarea = this.document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      this.document.body.appendChild(textarea);
      textarea.select();
      const ok = this.document.execCommand('copy');
      this.document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }

  public refreshNow(): void {
    const id = this.tripId();
    if (!id || this.isRefreshing()) {
      return;
    }
    this.fetchTrigger$.next({ id, refresh: true });
  }

  public toggleAutoRefresh(): void {
    this.autoRefresh.update((v) => !v);
  }

  public goBack(): void {
    const win = this.document.defaultView;
    if (win && win.history.length > 1) {
      win.history.back();
    }
  }

  private computeLiveState(rawStops: Via[], now: number): { stops: LiveStopView[]; summary: LiveSummary } {
    if (rawStops.length === 0) {
      return {
        stops: [],
        summary: {
          phase: 'unknown',
          headline: 'Keine Halte verfügbar',
          subline: '',
          prevStop: null,
          focusStop: null,
          nextStop: null,
          destinationStop: null,
          segmentPercent: 0,
          overallPercent: 0,
          completedStops: 0,
          totalStops: 0,
          delayMinutes: 0,
          remainingLabel: '–',
          etaLabel: '–',
        },
      };
    }

    let prevDayKey = '';
    const views: LiveStopView[] = rawStops.map((stop, index) => {
      const arrSchedIso = stop.arrivalSchedule ?? stop.arrival ?? stop.timeSchedule ?? stop.time;
      const arrEffIso = stop.arrivalDelayed ?? stop.arrival ?? stop.timeDelayed ?? stop.time ?? arrSchedIso;
      const depSchedIso = stop.departureSchedule ?? stop.departure ?? stop.timeSchedule ?? stop.time;
      const depEffIso = stop.departureDelayed ?? stop.departure ?? stop.timeDelayed ?? stop.time ?? depSchedIso;

      const arrMs = parseMs(arrEffIso ?? depEffIso);
      const depMs = parseMs(depEffIso ?? arrEffIso);
      const arrSchedMs = parseMs(arrSchedIso ?? depSchedIso);
      const depSchedMs = parseMs(depSchedIso ?? arrSchedIso);

      const arrSched = formatClock(arrSchedIso);
      const arrActual = formatClock(arrEffIso);
      const depSched = formatClock(depSchedIso);
      const depActual = formatClock(depEffIso);

      const primaryTs = arrEffIso ?? depEffIso;
      const dayKey = getLocalDayKey(primaryTs);
      let dayDivider = '';
      if (index > 0 && dayKey && prevDayKey && dayKey !== prevDayKey) {
        dayDivider = formatDayLabel(primaryTs);
      }
      if (dayKey) {
        prevDayKey = dayKey;
      }

      const dwell =
        arrMs !== null && depMs !== null && depMs > arrMs
          ? Math.round((depMs - arrMs) / 60000)
          : 0;

      return {
        stop,
        index,
        status: stop.cancelled ? 'cancelled' : 'upcoming',
        slug: slugifyPlace(stop.place),
        dayDivider,
        arrSched: arrSched || arrActual,
        arrActual: arrActual || arrSched,
        arrDelayed: Boolean(stop.arrivalDelayed && arrSched && arrActual && arrSched !== arrActual),
        depSched: depSched || depActual,
        depActual: depActual || depSched,
        depDelayed: Boolean(stop.departureDelayed && depSched && depActual && depSched !== depActual),
        arrMs,
        depMs,
        arrSchedMs,
        depSchedMs,
        dwellMinutes: dwell,
        segmentPercent: 0,
      };
    });

    const activeIndices = views
      .filter((v) => !v.stop.cancelled && (v.arrMs !== null || v.depMs !== null))
      .map((v) => v.index);

    const firstIdx = activeIndices.length > 0 ? activeIndices[0] : 0;
    const lastIdx = activeIndices.length > 0 ? activeIndices[activeIndices.length - 1] : views.length - 1;
    const dest = views[lastIdx];

    let phase: TripPhase = 'unknown';
    let prevStop: LiveStopView | null = null;
    let nextStop: LiveStopView | null = null;
    let currentIdx = -1;
    let segmentPercent = 0;
    let overallPercent = 0;
    let completedStops = 0;

    const firstDep = views[firstIdx].depMs ?? views[firstIdx].arrMs;
    const lastArr = dest.arrMs ?? dest.depMs;

    if (firstDep !== null && now < firstDep) {
      phase = 'before';
      nextStop = views[firstIdx];
      overallPercent = 0;
      completedStops = 0;
    } else if (lastArr !== null && now > lastArr) {
      phase = 'finished';
      prevStop = dest;
      nextStop = dest;
      overallPercent = 100;
      completedStops = views.length;
      for (const v of views) {
        if (!v.stop.cancelled) {
          v.status = 'passed';
          v.segmentPercent = 100;
        }
      }
    } else {
      // Check if currently dwelling at a stop
      for (const idx of activeIndices) {
        const s = views[idx];
        const a = s.arrMs ?? s.depMs;
        const d = s.depMs ?? s.arrMs;
        if (a !== null && d !== null && now >= a && now <= d) {
          phase = 'at_stop';
          currentIdx = idx;
          prevStop = s;
          const nextPos = activeIndices.indexOf(idx) + 1;
          nextStop = nextPos < activeIndices.length ? views[activeIndices[nextPos]] : s;
          completedStops = idx + 1;
          overallPercent = lastIdx > 0 ? clamp(Math.round((idx / lastIdx) * 100), 0, 100) : 100;
          break;
        }
      }

      // Otherwise between two stops
      if (phase === 'unknown') {
        for (let i = 0; i < activeIndices.length - 1; i++) {
          const p = views[activeIndices[i]];
          const n = views[activeIndices[i + 1]];
          const pDep = p.depMs ?? p.arrMs;
          const nArr = n.arrMs ?? n.depMs;
          if (pDep !== null && nArr !== null && now > pDep && now < nArr) {
            phase = 'in_transit';
            prevStop = p;
            nextStop = n;
            const span = nArr - pDep;
            segmentPercent = span > 0 ? clamp(((now - pDep) / span) * 100, 0, 100) : 50;
            p.segmentPercent = segmentPercent;
            completedStops = activeIndices[i] + 1;
            overallPercent =
              lastIdx > 0
                ? clamp(Math.round(((activeIndices[i] + segmentPercent / 100) / lastIdx) * 100), 0, 100)
                : 0;
            break;
          }
        }
      }

      // Mark stop statuses
      const refIdx = currentIdx !== -1 ? currentIdx : prevStop ? prevStop.index : -1;
      for (const v of views) {
        if (v.stop.cancelled) {
          continue;
        }
        if (currentIdx !== -1 && v.index === currentIdx) {
          v.status = 'current';
        } else if (refIdx !== -1 && v.index <= refIdx) {
          v.status = 'passed';
          if (v.index < refIdx) {
            v.segmentPercent = 100;
          }
        } else if (nextStop && v.index === nextStop.index) {
          v.status = 'next';
        }
      }
    }

    const focusStop =
      phase === 'at_stop' && currentIdx !== -1 ? views[currentIdx] : nextStop ?? views[firstIdx];
    const targetMs =
      phase === 'before'
        ? firstDep
        : phase === 'at_stop'
          ? focusStop.depMs ?? focusStop.arrMs
          : nextStop?.arrMs ?? nextStop?.depMs ?? null;

    const etaMinutes = targetMs !== null ? Math.max(0, Math.round((targetMs - now) / 60000)) : 0;
    const remainingMinutes =
      lastArr !== null && now < lastArr ? Math.max(0, Math.round((lastArr - now) / 60000)) : 0;

    const delayRefEff =
      phase === 'before' ? focusStop.depMs ?? focusStop.arrMs : focusStop.arrMs ?? focusStop.depMs;
    const delayRefSched =
      phase === 'before'
        ? focusStop.depSchedMs ?? focusStop.arrSchedMs
        : focusStop.arrSchedMs ?? focusStop.depSchedMs;
    const delayMinutes =
      delayRefEff !== null && delayRefSched !== null
        ? Math.max(0, Math.round((delayRefEff - delayRefSched) / 60000))
        : 0;

    let headline = 'Fahrtverlauf';
    let subline = '';
    if (phase === 'before') {
      headline = `Abfahrt ab ${focusStop.stop.place}`;
      subline =
        etaMinutes <= 0
          ? 'Abfahrt in Kürze'
          : `Startet in ${formatMinutesLabel(etaMinutes)}`;
    } else if (phase === 'at_stop') {
      headline = `Aktueller Halt: ${focusStop.stop.place}`;
      subline =
        focusStop.index === lastIdx
          ? 'Endbahnhof erreicht'
          : `Weiterfahrt in ${formatMinutesLabel(etaMinutes)}`;
    } else if (phase === 'in_transit' && nextStop) {
      headline = `Nächster Halt: ${nextStop.stop.place}`;
      subline =
        etaMinutes <= 0
          ? 'Ankunft in Kürze'
          : `Ankunft in ${formatMinutesLabel(etaMinutes)}`;
    } else if (phase === 'finished') {
      headline = `Fahrt beendet`;
      subline = `Ankunft in ${dest.stop.place} um ${dest.arrActual || dest.depActual} Uhr`;
    }

    return {
      stops: views,
      summary: {
        phase,
        headline,
        subline,
        prevStop,
        focusStop,
        nextStop,
        destinationStop: dest,
        segmentPercent: Math.round(segmentPercent),
        overallPercent,
        completedStops,
        totalStops: views.length,
        delayMinutes,
        remainingLabel: phase === 'finished' ? 'Angekommen' : formatMinutesLabel(remainingMinutes),
        etaLabel: phase === 'finished' ? 'Angekommen' : formatMinutesLabel(etaMinutes),
      },
    };
  }
}
