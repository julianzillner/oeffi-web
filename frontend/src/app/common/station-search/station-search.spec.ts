import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatAutocompleteSelectedEvent } from '@angular/material/autocomplete';
import { Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { Api, Station } from '../../api';
import { StationSearch } from './station-search';

describe('StationSearch', () => {
  let component: StationSearch;
  let fixture: ComponentFixture<StationSearch>;
  let apiMock: { getStations: ReturnType<typeof vi.fn> };
  let routerMock: { navigate: ReturnType<typeof vi.fn> };

  const frankfurt: Station = {
    slug: 'frankfurt-main-hbf',
    name: 'Frankfurt (Main) Hbf',
    id: 'de-DELFI_de:06412:10',
  };

  beforeEach(async () => {
    apiMock = {
      getStations: vi.fn().mockReturnValue(of({ stations: [frankfurt] })),
    };
    routerMock = {
      navigate: vi.fn().mockResolvedValue(true),
    };

    await TestBed.configureTestingModule({
      imports: [StationSearch],
      providers: [
        { provide: Api, useValue: apiMock },
        { provide: Router, useValue: routerMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(StationSearch);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('navigates using URL-safe slug when selecting a station with parentheses', () => {
    const event = {
      option: { value: frankfurt },
    } as unknown as MatAutocompleteSelectedEvent;

    component.onOptionSelected(event);

    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'frankfurt-main-hbf'], {
      state: { stationName: 'Frankfurt (Main) Hbf' },
    });
  });

  it('resolves free-text submit to slug without putting parentheses in the URL', () => {
    component.searchControl.setValue('frankfurt am main');
    component.onSubmit();

    expect(apiMock.getStations).toHaveBeenCalledWith('frankfurt am main');
    expect(routerMock.navigate).toHaveBeenCalledWith(['/', 'frankfurt-main-hbf'], {
      state: { stationName: 'Frankfurt (Main) Hbf' },
    });
  });

  it('shows error and does not navigate when submit finds no station', () => {
    apiMock.getStations.mockReturnValue(of({ stations: [] }));

    component.searchControl.setValue('unbekannter bahnhof xyz');
    component.onSubmit();

    expect(routerMock.navigate).not.toHaveBeenCalled();
    expect(component.searchError()).toBe('Kein Bahnhof für "unbekannter bahnhof xyz" gefunden.');
  });

  it('shows error when search API fails on submit', () => {
    apiMock.getStations.mockReturnValue(throwError(() => new Error('network error')));

    component.searchControl.setValue('frankfurt am main');
    component.onSubmit();

    expect(routerMock.navigate).not.toHaveBeenCalled();
    expect(component.searchError()).toBe('Suche aktuell nicht erreichbar.');
  });
});
