import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { Api, PlanResponse, Station } from '../api';
import { RoutePlanner } from './route-planner';

describe('RoutePlanner', () => {
  let component: RoutePlanner;
  let fixture: ComponentFixture<RoutePlanner>;
  let apiMock: {
    getStations: ReturnType<typeof vi.fn>;
    planRoute: ReturnType<typeof vi.fn>;
  };
  let router: Router;

  const passau: Station = { slug: 'passau-hbf', name: 'Passau Hbf', id: 'de:09262:156' };
  const munich: Station = { slug: 'munchen-hbf', name: 'München Hbf', id: 'de:09162:100' };

  const sampleResponse: PlanResponse = {
    from: passau,
    to: munich,
    time: '2027-01-15T08:00:00Z',
    arriveBy: false,
    previousPageCursor: 'prev-cursor',
    nextPageCursor: 'next-cursor',
    itineraries: [
      {
        duration: 8100,
        startTime: '2027-01-15T08:05:00Z',
        endTime: '2027-01-15T10:20:00Z',
        startScheduled: '2027-01-15T08:00:00Z',
        startDelayed: '2027-01-15T08:05:00Z',
        endScheduled: '2027-01-15T10:20:00Z',
        transfers: 1,
        realTime: true,
        legs: [
          {
            mode: 'REGIONAL_RAIL',
            line: 'RE3',
            category: 'RE',
            agencyName: 'DB Regio Bayern',
            direction: 'Landshut (Bay) Hbf',
            startTime: '2027-01-15T08:05:00Z',
            endTime: '2027-01-15T09:10:00Z',
            startScheduled: '2027-01-15T08:00:00Z',
            startDelayed: '2027-01-15T08:05:00Z',
            duration: 3900,
            from: { place: 'Passau Hbf', role: 'origin', platform: '4', platformSchedule: '3' },
            to: { place: 'Landshut (Bay) Hbf', role: 'destination', platform: '2' },
            intermediateStops: [{ place: 'Plattling', role: 'via', arrival: '2027-01-15T08:30:00Z' }],
            alerts: [{ header: 'Bauarbeiten' }],
          },
          {
            mode: 'WALK',
            duration: 240,
            distance: 150,
            startTime: '2027-01-15T09:10:00Z',
            endTime: '2027-01-15T09:14:00Z',
            from: { place: 'Landshut (Bay) Hbf', role: 'origin' },
            to: { place: 'Landshut (Bay) Hbf', role: 'destination' },
          },
          {
            mode: 'HIGHSPEED_RAIL',
            line: 'ICE 99',
            category: 'ICE',
            direction: 'München Hbf',
            startTime: '2027-01-15T09:20:00Z',
            endTime: '2027-01-15T10:20:00Z',
            duration: 3600,
            from: { place: 'Landshut (Bay) Hbf', role: 'origin', platform: '1' },
            to: { place: 'München Hbf', role: 'destination', platform: '18' },
          },
        ],
      },
    ],
  };

  async function setup(queryParams: Record<string, string> = {}) {
    apiMock = {
      getStations: vi.fn().mockReturnValue(of({ stations: [passau, munich] })),
      planRoute: vi.fn().mockReturnValue(of(sampleResponse)),
    };

    await TestBed.configureTestingModule({
      imports: [RoutePlanner],
      providers: [
        provideRouter([]),
        { provide: Api, useValue: apiMock },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              queryParamMap: convertToParamMap(queryParams),
            },
          },
        },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(RoutePlanner);
    component = fixture.componentInstance;
    await fixture.whenStable();
  }

  it('validates missing and identical stations', async () => {
    await setup();

    component.onSubmit();
    expect(component.errorMessage()).toBe('Bitte Start- und Zielbahnhof eingeben.');
    expect(apiMock.planRoute).not.toHaveBeenCalled();

    component.fromControl.setValue(passau);
    component.toControl.setValue(passau);
    component.onSubmit();
    expect(component.errorMessage()).toBe('Start- und Zielbahnhof dürfen nicht identisch sein.');
    expect(apiMock.planRoute).not.toHaveBeenCalled();
  });

  it('swaps origin and destination stations', async () => {
    await setup();

    component.fromControl.setValue(passau);
    component.toControl.setValue(munich);
    component.swapStations();

    expect(component.fromControl.value).toEqual(munich);
    expect(component.toControl.value).toEqual(passau);
  });

  it('submits a future trip with rail filter, arriveBy, and directOnly', async () => {
    await setup();

    component.fromControl.setValue(passau);
    component.toControl.setValue(munich);
    component.dateControl.setValue('2027-01-15');
    component.timeControl.setValue('09:00');
    component.arriveBy.set(true);
    component.modeFilter.set('rail');
    component.directOnly.set(true);

    component.onSubmit();
    fixture.detectChanges();

    expect(apiMock.planRoute).toHaveBeenCalledTimes(1);
    const callArg = apiMock.planRoute.mock.calls[0][0];
    expect(callArg.from).toBe('passau-hbf');
    expect(callArg.to).toBe('munchen-hbf');
    expect(callArg.arriveBy).toBe(true);
    expect(callArg.mode).toBe('rail');
    expect(callArg.maxTransfers).toBe(0);
    expect(new Date(callArg.time).toISOString()).toBe(callArg.time);

    const view = component.itineraryViews()[0];
    expect(view.durationLabel).toBe('2 Std. 15 Min.');
    expect(view.transfersLabel).toBe('1 Umstieg');
    expect(view.departurePlatform).toBe('4');
    expect(view.departurePlatformSchedule).toBe('3');
    expect(view.alertCount).toBe(1);
    expect(view.legs[2].waitMinutesBefore).toBe(10);
  });

  it('expands itinerary details and paginates using cursors', async () => {
    await setup({
      from: 'passau-hbf',
      to: 'munchen-hbf',
      time: '2027-01-15T08:00:00Z',
    });

    expect(apiMock.planRoute).toHaveBeenCalledTimes(1);
    const key = component.itineraryViews()[0].key;
    component.toggleItinerary(key);
    expect(component.expandedKey()).toBe(key);

    component.loadNext();
    expect(apiMock.planRoute).toHaveBeenCalledTimes(2);
    expect(apiMock.planRoute.mock.calls[1][0].pageCursor).toBe('next-cursor');

    component.loadPrevious();
    expect(apiMock.planRoute).toHaveBeenCalledTimes(3);
    expect(apiMock.planRoute.mock.calls[2][0].pageCursor).toBe('prev-cursor');
  });

  it('shows API error message when route planning fails', async () => {
    await setup();
    apiMock.planRoute.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 404, error: { error: 'Zielbahnhof nicht gefunden.' } })),
    );

    component.fromControl.setValue('passau-hbf');
    component.toControl.setValue('unbekannt');
    component.onSubmit();

    expect(component.planResult()).toBeNull();
    expect(component.errorMessage()).toBe('Zielbahnhof nicht gefunden.');
  });

  it('sets tomorrow morning preset to 08:00', async () => {
    await setup();

    component.arriveBy.set(true);
    component.setPresetTomorrowMorning();

    expect(component.arriveBy()).toBe(false);
    expect(component.timeControl.value).toBe('08:00');
  });
});
