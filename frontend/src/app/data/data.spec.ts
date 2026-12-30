import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { Api } from '../api';
import { Data } from './data';

describe('Data time switcher', () => {
  let component: Data;
  let fixture: ComponentFixture<Data>;
  let apiMock: {
    getStations: ReturnType<typeof vi.fn>;
    getArrivalsBoard: ReturnType<typeof vi.fn>;
    getDeparturesBoard: ReturnType<typeof vi.fn>;
  };
  let router: Router;

  async function setup(queryParams: Record<string, string> = {}) {
    apiMock = {
      getStations: vi.fn().mockReturnValue(of({ stations: [] })),
      getArrivalsBoard: vi.fn().mockReturnValue(
        of({ data: { arrivals: [] }, resolvedName: 'Passau Hbf', resolvedStopId: 'de:09262:156' }),
      ),
      getDeparturesBoard: vi.fn().mockReturnValue(
        of({ data: { departures: [] }, resolvedName: 'Passau Hbf', resolvedStopId: 'de:09262:156' }),
      ),
    };

    await TestBed.configureTestingModule({
      imports: [Data],
      providers: [
        provideRouter([]),
        { provide: Api, useValue: apiMock },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ place: 'passau-hbf' })),
            snapshot: { queryParamMap: convertToParamMap(queryParams) },
          },
        },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(Data);
    component = fixture.componentInstance;
    await fixture.whenStable();
  }

  it('shifts backwards/forwards by 1 hour and resets to live now', async () => {
    await setup();
    expect(component.isCustomTime()).toBe(false);

    component.shiftTime(-1);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.isCustomTime()).toBe(true);
    const pastCall = apiMock.getDeparturesBoard.mock.calls.at(-1);
    expect(pastCall?.[0]).toBe('passau-hbf');
    expect(typeof pastCall?.[2]).toBe('string');

    const t1 = component.selectedTime()!.getTime();
    component.shiftTime(2);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(component.selectedTime()!.getTime() - t1).toBe(2 * 60 * 60 * 1000);

    component.resetToNow();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(component.isCustomTime()).toBe(false);
    expect(apiMock.getDeparturesBoard.mock.calls.at(-1)?.[2]).toBeUndefined();
  });

  it('initializes selectedTime from ?time= query parameter', async () => {
    const iso = '2026-12-30T16:30:00.000Z';
    await setup({ time: iso });

    expect(component.isCustomTime()).toBe(true);
    expect(component.selectedTime()?.toISOString()).toBe(iso);
    expect(apiMock.getArrivalsBoard).toHaveBeenCalledWith('passau-hbf', 'rail', iso);
    expect(apiMock.getDeparturesBoard).toHaveBeenCalledWith('passau-hbf', 'rail', iso);
  });

  it('filters by specific transport types and initializes from ?transport=', async () => {
    await setup({ transport: 'long_distance' });
    expect(component.transport()).toBe('long_distance');
    expect(apiMock.getDeparturesBoard).toHaveBeenCalledWith('passau-hbf', 'long_distance', undefined);

    component.transport.set('suburban');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(apiMock.getDeparturesBoard.mock.calls.at(-1)?.[1]).toBe('suburban');

    component.transport.set('subway');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(apiMock.getDeparturesBoard.mock.calls.at(-1)?.[1]).toBe('subway');

    component.transport.set('tram');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(apiMock.getDeparturesBoard.mock.calls.at(-1)?.[1]).toBe('tram');
  });
});
