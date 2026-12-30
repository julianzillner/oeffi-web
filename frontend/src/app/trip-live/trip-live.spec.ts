import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { Api, TripDetails } from '../api';
import { TripLive } from './trip-live';

describe('TripLive', () => {
  let component: TripLive;
  let fixture: ComponentFixture<TripLive>;
  let apiMock: { getTripDetails: ReturnType<typeof vi.fn> };
  let queryMap$: BehaviorSubject<ReturnType<typeof convertToParamMap>>;

  const sampleTrip: TripDetails = {
    line: 'ICE 524',
    category: 'ICE',
    mode: 'HIGHSPEED_RAIL',
    direction: 'München Hbf',
    agencyName: 'DB Fernverkehr AG',
    realTime: true,
    updatedAt: '2026-12-30T10:15:00Z',
    stops: [
      {
        place: 'Passau Hbf',
        role: 'origin',
        departureSchedule: '2026-12-30T10:00:00Z',
        departure: '2026-12-30T10:00:00Z',
        platform: '3',
      },
      {
        place: 'Plattling',
        role: 'via',
        arrivalSchedule: '2026-12-30T10:20:00Z',
        arrival: '2026-12-30T10:25:00Z',
        arrivalDelayed: '2026-12-30T10:25:00Z',
        departureSchedule: '2026-12-30T10:22:00Z',
        departure: '2026-12-30T10:27:00Z',
        departureDelayed: '2026-12-30T10:27:00Z',
        platform: '5',
      },
      {
        place: 'München Hbf',
        role: 'destination',
        arrivalSchedule: '2026-12-30T11:30:00Z',
        arrival: '2026-12-30T11:35:00Z',
        arrivalDelayed: '2026-12-30T11:35:00Z',
        platform: '18',
      },
    ],
  };

  async function setup(initialQuery: Record<string, string> = {}) {
    apiMock = {
      getTripDetails: vi.fn().mockReturnValue(of(sampleTrip)),
    };
    queryMap$ = new BehaviorSubject(convertToParamMap(initialQuery));

    await TestBed.configureTestingModule({
      imports: [TripLive],
      providers: [
        provideRouter([]),
        { provide: Api, useValue: apiMock },
        {
          provide: ActivatedRoute,
          useValue: { queryParamMap: queryMap$.asObservable() },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TripLive);
    component = fixture.componentInstance;
    await fixture.whenStable();
  }

  it('shows empty state when no tripId is provided', async () => {
    await setup();

    expect(apiMock.getTripDetails).not.toHaveBeenCalled();
    expect(component.tripId()).toBe('');
  });

  it('computes before, in_transit, at_stop, and finished phases accurately', async () => {
    await setup({ tripId: 'trip-ice-524' });
    expect(apiMock.getTripDetails).toHaveBeenCalledWith('trip-ice-524', false);

    // Before departure
    component.nowMs.set(new Date('2026-12-30T09:50:00Z').getTime());
    expect(component.summary().phase).toBe('before');
    expect(component.summary().overallPercent).toBe(0);
    expect(component.summary().headline).toBe('Abfahrt ab Passau Hbf');

    // In transit halfway between Passau (10:00) and Plattling (10:25 delayed)
    component.nowMs.set(new Date('2026-12-30T10:12:30Z').getTime());
    expect(component.summary().phase).toBe('in_transit');
    expect(component.summary().segmentPercent).toBe(50);
    expect(component.summary().delayMinutes).toBe(5);
    expect(component.summary().headline).toBe('Nächster Halt: Plattling');
    expect(component.stops()[0].status).toBe('passed');
    expect(component.stops()[1].status).toBe('next');

    // Dwelling at Plattling (10:25–10:27)
    component.nowMs.set(new Date('2026-12-30T10:26:00Z').getTime());
    expect(component.summary().phase).toBe('at_stop');
    expect(component.summary().headline).toBe('Aktueller Halt: Plattling');
    expect(component.stops()[1].status).toBe('current');

    // Finished after München (11:35 delayed)
    component.nowMs.set(new Date('2026-12-30T12:00:00Z').getTime());
    expect(component.summary().phase).toBe('finished');
    expect(component.summary().overallPercent).toBe(100);
    expect(component.summary().remainingLabel).toBe('Angekommen');
  });

  it('bypasses cache on manual refresh and toggles auto-refresh', async () => {
    const now = Date.now();
    await setup({ tripId: 'trip-ice-524' });
    apiMock.getTripDetails.mockReturnValue(
      of({
        ...sampleTrip,
        stops: [
          { ...sampleTrip.stops[0], departureSchedule: new Date(now - 600000).toISOString(), departure: new Date(now - 600000).toISOString() },
          {
            ...sampleTrip.stops[2],
            arrivalSchedule: new Date(now + 1800000).toISOString(),
            arrival: new Date(now + 1800000).toISOString(),
            arrivalDelayed: undefined,
          },
        ],
      }),
    );
    component.autoRefresh.set(true);

    component.refreshNow();
    expect(apiMock.getTripDetails).toHaveBeenLastCalledWith('trip-ice-524', true);

    expect(component.autoRefresh()).toBe(true);
    component.toggleAutoRefresh();
    expect(component.autoRefresh()).toBe(false);
  });

  it('shows error state when API call fails', async () => {
    await setup();
    apiMock.getTripDetails.mockReturnValue(throwError(() => new Error('boom')));
    queryMap$.next(convertToParamMap({ tripId: 'trip-fail' }));
    await fixture.whenStable();

    expect(component.details()).toBeNull();
    expect(component.errorMessage()).toBe('Live-Fahrtverlauf konnte nicht geladen werden.');
  });

  it('builds shareable trip URL and copies to clipboard', async () => {
    await setup({ tripId: '20261230_10:00_de:ICE524' });
    const url = component.getShareUrl();
    expect(url).toContain('/trip?tripId=20261230_10%3A00_de%3AICE524');

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    Object.defineProperty(window.navigator, 'share', {
      value: undefined,
      configurable: true,
    });

    await component.shareTrip();
    expect(writeText).toHaveBeenCalledWith(url);
    expect(component.shareState()).toBe('copied');
  });

  it('pauses auto-refresh when an archived trip is loaded', async () => {
    await setup();
    apiMock.getTripDetails.mockReturnValue(
      of({ ...sampleTrip, archived: true, realTime: false }),
    );
    queryMap$.next(convertToParamMap({ tripId: 'trip-archived' }));
    await fixture.whenStable();

    expect(component.details()?.archived).toBe(true);
    expect(component.autoRefresh()).toBe(false);
  });
});
