import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { Api, JourneyEntry } from '../../api';
import { JourneyCard } from './journey-card';

function createEntry(overrides: Partial<JourneyEntry> = {}): JourneyEntry {
  return {
    id: 'j-1',
    tripId: 'j-1',
    timeSchedule: '2026-12-22T14:05:00+01:00',
    time: '2026-12-22T14:05:00+01:00',
    line: 'ICE 28',
    category: 'ICE',
    platform: '4',
    direction: 'München Hbf',
    origin: { place: 'Wien Hbf' },
    destination: { place: 'München Hbf' },
    via: [],
    ...overrides,
  };
}

describe('JourneyCard', () => {
  let fixture: ComponentFixture<JourneyCard>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [JourneyCard],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(JourneyCard);
  });

  function render(item: JourneyEntry, mode: 'arrival' | 'departure'): HTMLElement {
    fixture.componentRef.setInput('item', item);
    fixture.componentRef.setInput('mode', mode);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows departure on left and arrival with delay on right in arrival mode when origin time exists', () => {
    const el = render(
      createEntry({
        timeSchedule: '2026-12-22T14:05:00+01:00',
        timeDelayed: '2026-12-22T14:12:00+01:00',
        origin: {
          place: 'Wien Hbf',
          timeSchedule: '2026-12-22T12:10:00+01:00',
        },
        destination: { place: 'München Hbf' },
      }),
      'arrival',
    );

    const dep = el.querySelector('.time-departure');
    const arr = el.querySelector('.time-arrival');

    expect(dep?.querySelector('.time-label')?.textContent?.trim()).toBe('Abfahrt');
    expect(dep?.textContent).toContain('12:10');
    expect(arr?.querySelector('.time-label')?.textContent?.trim()).toBe('Ankunft');
    expect(arr?.querySelector('.scheduled-struck')?.textContent?.trim()).toBe('14:05');
    expect(arr?.querySelector('.delay')?.textContent?.trim()).toBe('+7 min');
    expect(arr?.querySelector('.actual')?.textContent?.trim()).toBe('14:12');
  });

  it('shows placeholder on left and arrival time with delay on right in arrival mode without origin time', () => {
    const el = render(
      createEntry({
        timeSchedule: '2026-12-22T14:05:00+01:00',
        timeDelayed: '2026-12-22T14:10:00+01:00',
      }),
      'arrival',
    );

    const dep = el.querySelector('.time-departure');
    const arr = el.querySelector('.time-arrival');

    expect(dep?.querySelector('.time-unavailable')?.textContent?.trim()).toBe('–');
    expect(arr?.querySelector('.scheduled-struck')?.textContent?.trim()).toBe('14:05');
    expect(arr?.querySelector('.delay')?.textContent?.trim()).toBe('+5 min');
    expect(arr?.querySelector('.actual')?.textContent?.trim()).toBe('14:10');
  });

  it('shows departure on left and on-time status on right in departure mode without delay or destination time', () => {
    const el = render(createEntry(), 'departure');

    const dep = el.querySelector('.time-departure');
    const arr = el.querySelector('.time-arrival');

    expect(dep?.querySelector('.time-label')?.textContent?.trim()).toBe('Abfahrt');
    expect(dep?.querySelector('.scheduled')?.textContent?.trim()).toBe('14:05');
    expect(arr?.querySelector('.on-time')?.textContent?.trim()).toBe('pünktlich');
  });

  it('shows crossed-out scheduled departure on left and delayed time on right in departure mode', () => {
    const el = render(
      createEntry({
        timeSchedule: '2026-12-22T14:05:00+01:00',
        timeDelayed: '2026-12-22T14:14:00+01:00',
      }),
      'departure',
    );

    const dep = el.querySelector('.time-departure');
    const arr = el.querySelector('.time-arrival');

    expect(dep?.querySelector('.scheduled-struck')?.textContent?.trim()).toBe('14:05');
    expect(dep?.querySelector('.delay')).toBeNull();
    expect(arr?.querySelector('.time-label')?.textContent?.trim()).toBe('Voraussichtlich');
    expect(arr?.querySelector('.delay')?.textContent?.trim()).toBe('+9 min');
    expect(arr?.querySelector('.actual')?.textContent?.trim()).toBe('14:14');
  });

  it('shows departure on left and destination arrival on right in departure mode when destination time exists', () => {
    const el = render(
      createEntry({
        timeSchedule: '2026-12-22T14:05:00+01:00',
        timeDelayed: '2026-12-22T14:10:00+01:00',
        origin: { place: 'Wien Hbf' },
        destination: {
          place: 'München Hbf',
          timeSchedule: '2026-12-22T16:20:00+01:00',
          timeDelayed: '2026-12-22T16:25:00+01:00',
        },
      }),
      'departure',
    );

    const dep = el.querySelector('.time-departure');
    const arr = el.querySelector('.time-arrival');

    expect(dep?.querySelector('.scheduled-struck')?.textContent?.trim()).toBe('14:05');
    expect(dep?.querySelector('.delay')?.textContent?.trim()).toBe('+5 min');
    expect(dep?.querySelector('.actual')?.textContent?.trim()).toBe('14:10');
    expect(arr?.querySelector('.time-label')?.textContent?.trim()).toBe('Ankunft');
    expect(arr?.querySelector('.scheduled-struck')?.textContent?.trim()).toBe('16:20');
    expect(arr?.querySelector('.delay')?.textContent?.trim()).toBe('+5 min');
    expect(arr?.querySelector('.actual')?.textContent?.trim()).toBe('16:25');
  });

  it('clamps negative delay to 0 and hides time row when no timestamps are present', () => {
    const earlyEl = render(
      createEntry({
        timeSchedule: '2026-12-22T14:05:00+01:00',
        timeDelayed: '2026-12-22T14:03:00+01:00',
      }),
      'arrival',
    );
    expect(earlyEl.querySelector('.delay')).toBeNull();
    expect(earlyEl.querySelector('.time-arrival .scheduled')?.textContent?.trim()).toBe('14:05');

    const emptyEl = render(
      createEntry({
        timeSchedule: undefined,
        time: undefined,
        timeDelayed: undefined,
      }),
      'arrival',
    );
    expect(emptyEl.querySelector('.times-row')).toBeNull();
  });

  it('loads intermediate stops with times when expanding the route', () => {
    const getTripDetails = vi.fn().mockReturnValue(
      of({
        stops: [
          {
            place: 'Wien Hbf',
            role: 'origin',
            timeSchedule: '2026-12-22T12:10:00+01:00',
            time: '2026-12-22T12:10:00+01:00',
          },
          {
            place: 'Passau Hbf',
            role: 'via',
            timeSchedule: '2026-12-22T14:05:00+01:00',
            time: '2026-12-22T14:10:00+01:00',
            timeDelayed: '2026-12-22T14:10:00+01:00',
          },
          {
            place: 'München Hbf',
            role: 'destination',
            timeSchedule: '2026-12-22T16:20:00+01:00',
            time: '2026-12-22T16:20:00+01:00',
          },
        ],
      }),
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [JourneyCard],
      providers: [provideRouter([]), { provide: Api, useValue: { getTripDetails } }],
    });
    const localFixture = TestBed.createComponent(JourneyCard);
    localFixture.componentRef.setInput(
      'item',
      createEntry({
        place: 'Passau Hbf',
        via: [
          { place: 'Wien Hbf', role: 'origin' },
          { place: 'Passau Hbf', role: 'current' },
          { place: 'München Hbf', role: 'destination' },
        ],
      }),
    );
    localFixture.componentRef.setInput('mode', 'departure');
    localFixture.detectChanges();

    const el = localFixture.nativeElement as HTMLElement;
    (el.querySelector('.route-toggle') as HTMLButtonElement).click();
    localFixture.detectChanges();

    expect(getTripDetails).toHaveBeenCalledWith('j-1');
    const stops = el.querySelectorAll('.route-stop');
    expect(stops.length).toBe(3);
    expect(stops[1].classList.contains('is-current')).toBe(true);
    expect(stops[1].querySelector('.time-scheduled-struck')?.textContent?.trim()).toBe('14:05');
    expect(stops[1].querySelector('.time-actual')?.textContent?.trim()).toBe('14:10');
    expect(el.querySelector('.time-arrival .scheduled')?.textContent?.trim()).toBe('16:20');
  });

  it('auto-loads origin departure time in arrival mode when missing', () => {
    const getTripDetails = vi.fn().mockReturnValue(
      of({
        stops: [
          {
            place: 'Wien Hbf',
            role: 'origin',
            timeSchedule: '2026-12-22T12:10:00+01:00',
            time: '2026-12-22T12:15:00+01:00',
            timeDelayed: '2026-12-22T12:15:00+01:00',
          },
          {
            place: 'Passau Hbf',
            role: 'destination',
            timeSchedule: '2026-12-22T14:05:00+01:00',
            time: '2026-12-22T14:05:00+01:00',
          },
        ],
      }),
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [JourneyCard],
      providers: [provideRouter([]), { provide: Api, useValue: { getTripDetails } }],
    });
    const localFixture = TestBed.createComponent(JourneyCard);
    localFixture.componentRef.setInput(
      'item',
      createEntry({
        place: 'Passau Hbf',
        origin: { place: 'Wien Hbf' },
        destination: { place: 'Passau Hbf' },
      }),
    );
    localFixture.componentRef.setInput('mode', 'arrival');
    localFixture.detectChanges();

    const el = localFixture.nativeElement as HTMLElement;
    expect(getTripDetails).toHaveBeenCalledTimes(1);
    expect(el.querySelector('.time-departure .scheduled-struck')?.textContent?.trim()).toBe('12:10');
    expect(el.querySelector('.time-departure .actual')?.textContent?.trim()).toBe('12:15');
    expect(el.querySelector('.time-arrival .scheduled')?.textContent?.trim()).toBe('14:05');
  });

  it('displays arrival, departure and platform for intermediate stops', () => {
    const getTripDetails = vi.fn().mockReturnValue(
      of({
        stops: [
          {
            place: 'Wien Hbf',
            role: 'origin',
            arrivalSchedule: '2026-12-22T12:08:00+01:00',
            arrival: '2026-12-22T12:08:00+01:00',
            departureSchedule: '2026-12-22T12:10:00+01:00',
            departure: '2026-12-22T12:10:00+01:00',
            platform: '8',
          },
          {
            place: 'Passau Hbf',
            role: 'via',
            arrivalSchedule: '2026-12-22T14:05:00+01:00',
            arrival: '2026-12-22T14:09:00+01:00',
            arrivalDelayed: '2026-12-22T14:09:00+01:00',
            departureSchedule: '2026-12-22T14:08:00+01:00',
            departure: '2026-12-22T14:12:00+01:00',
            departureDelayed: '2026-12-22T14:12:00+01:00',
            platform: '4',
          },
          {
            place: 'München Hbf',
            role: 'destination',
            arrivalSchedule: '2026-12-22T16:20:00+01:00',
            arrival: '2026-12-22T16:20:00+01:00',
            departureSchedule: '2026-12-22T16:22:00+01:00',
            departure: '2026-12-22T16:22:00+01:00',
            platform: '11',
          },
        ],
      }),
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [JourneyCard],
      providers: [provideRouter([]), { provide: Api, useValue: { getTripDetails } }],
    });
    const localFixture = TestBed.createComponent(JourneyCard);
    localFixture.componentRef.setInput(
      'item',
      createEntry({
        place: 'Passau Hbf',
        via: [
          { place: 'Wien Hbf', role: 'origin' },
          { place: 'Passau Hbf', role: 'current' },
          { place: 'München Hbf', role: 'destination' },
        ],
      }),
    );
    localFixture.componentRef.setInput('mode', 'departure');
    localFixture.detectChanges();

    const el = localFixture.nativeElement as HTMLElement;
    (el.querySelector('.route-toggle') as HTMLButtonElement).click();
    localFixture.detectChanges();

    const stops = el.querySelectorAll('.route-stop');
    expect(stops.length).toBe(3);

    // Origin shows departure only + platform
    const originEntries = stops[0].querySelectorAll('.time-entry');
    expect(originEntries.length).toBe(1);
    expect(originEntries[0].querySelector('.time-kind')?.textContent?.trim()).toBe('ab');
    expect(originEntries[0].textContent).toContain('12:10');
    expect(stops[0].querySelector('.route-platform')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Gl. 8');

    // Intermediate stop shows arrival and departure (with delays) + dwell + platform
    const midEntries = stops[1].querySelectorAll('.time-entry');
    expect(midEntries.length).toBe(2);
    expect(midEntries[0].querySelector('.time-kind')?.textContent?.trim()).toBe('an');
    expect(midEntries[0].querySelector('.time-scheduled-struck')?.textContent?.trim()).toBe('14:05');
    expect(midEntries[0].querySelector('.time-actual')?.textContent?.trim()).toBe('14:09');
    expect(midEntries[1].querySelector('.time-kind')?.textContent?.trim()).toBe('ab');
    expect(midEntries[1].querySelector('.time-scheduled-struck')?.textContent?.trim()).toBe('14:08');
    expect(midEntries[1].querySelector('.time-actual')?.textContent?.trim()).toBe('14:12');
    expect(stops[1].querySelector('.stop-dwell')?.textContent?.trim()).toBe('3 min');
    expect(stops[1].querySelector('.route-platform')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Gl. 4');

    // Destination shows arrival only + platform
    const destEntries = stops[2].querySelectorAll('.time-entry');
    expect(destEntries.length).toBe(1);
    expect(destEntries[0].querySelector('.time-kind')?.textContent?.trim()).toBe('an');
    expect(destEntries[0].textContent).toContain('16:20');
    expect(stops[2].querySelector('.route-platform')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Gl. 11');
  });

  it('displays agency, trip duration, platform change, alerts, cancelled stop and clickable links', () => {
    const getTripDetails = vi.fn().mockReturnValue(
      of({
        agencyName: 'DB Fernverkehr AG',
        alerts: [
          {
            header: 'Bauarbeiten',
            description: 'Umleitung über Regensburg',
            url: 'https://example.com/info',
          },
        ],
        stops: [
          {
            place: 'Wien Hbf',
            role: 'origin',
            departureSchedule: '2026-12-22T12:10:00+01:00',
            departure: '2026-12-22T12:10:00+01:00',
            platform: '8',
          },
          {
            place: 'Regensburg Hbf',
            role: 'via',
            arrivalSchedule: '2026-12-22T15:00:00+01:00',
            arrival: '2026-12-22T15:00:00+01:00',
            departureSchedule: '2026-12-22T15:04:00+01:00',
            departure: '2026-12-22T15:04:00+01:00',
            platform: '5',
            platformSchedule: '3',
            cancelled: true,
            alerts: [{ header: 'Halt entfällt' }],
          },
          {
            place: 'München Hbf',
            role: 'destination',
            arrivalSchedule: '2026-12-22T16:20:00+01:00',
            arrival: '2026-12-22T16:20:00+01:00',
            platform: '11',
          },
        ],
      }),
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [JourneyCard],
      providers: [provideRouter([]), { provide: Api, useValue: { getTripDetails } }],
    });
    const localFixture = TestBed.createComponent(JourneyCard);
    localFixture.componentRef.setInput(
      'item',
      createEntry({
        place: 'Wien Hbf',
        timeSchedule: '2026-12-22T12:10:00+01:00',
        time: '2026-12-22T12:10:00+01:00',
        platform: '4',
        platformSchedule: '3',
        destination: {
          place: 'München Hbf',
          timeSchedule: '2026-12-22T16:20:00+01:00',
          time: '2026-12-22T16:20:00+01:00',
        },
        via: [
          { place: 'Wien Hbf', role: 'current' },
          { place: 'München Hbf', role: 'destination' },
        ],
      }),
    );
    localFixture.componentRef.setInput('mode', 'departure');
    localFixture.detectChanges();

    const el = localFixture.nativeElement as HTMLElement;
    (el.querySelector('.route-toggle') as HTMLButtonElement).click();
    localFixture.detectChanges();

    expect(el.querySelector('.trip-duration')?.textContent?.trim()).toBe('4 Std. 10 Min.');
    expect(el.querySelector('.agency-name')?.textContent?.trim()).toBe('DB Fernverkehr AG');
    expect(el.querySelector('.platform-line .scheduled-struck')?.textContent?.trim()).toBe('3');
    expect(el.querySelector('.platform-line .platform-changed')?.textContent?.trim()).toBe('4');
    expect(el.querySelector('.alert-header')?.textContent?.trim()).toBe('Bauarbeiten');
    expect(el.querySelector('.alert-link')?.getAttribute('href')).toBe('https://example.com/info');

    const stops = el.querySelectorAll('.route-stop');
    expect(stops[0].querySelector('a.route-link')).toBeNull();
    expect(stops[1].classList.contains('is-cancelled')).toBe(true);
    expect(stops[1].querySelector('.stop-cancelled')?.textContent?.trim()).toBe('entfällt');
    expect(stops[1].querySelector('.stop-alert-text')?.textContent?.trim()).toBe('Halt entfällt');
    expect(stops[1].querySelector('.platform-struck')?.textContent?.trim()).toBe('3');
    expect(stops[1].querySelector('.platform-changed')?.textContent?.trim()).toBe('5');
    expect(stops[1].querySelector('a.route-link')?.getAttribute('href')).toBe('/regensburg-hbf');
    expect(stops[2].querySelector('a.route-link')?.getAttribute('href')).toBe('/munchen-hbf');
  });
});
