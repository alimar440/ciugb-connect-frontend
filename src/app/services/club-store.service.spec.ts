import { ClubStore } from './club-store.service';
import { Reservation, ReservationInput } from '../models/domain';
describe('Reservation lifecycle in local demonstration', () => {
  let store: ClubStore;
  const input = (): ReservationInput => ({
    fullName: 'Awa Test',
    phone: '+221770000000',
    quantity: 2,
    requestId: crypto.randomUUID(),
  });
  beforeEach(async () => {
    localStorage.removeItem('ciugb-reservations-demo-v2');
    localStorage.removeItem('ciugb-reservation-references-v2');
    spyOn(window, 'fetch').and.rejectWith(new Error('Local demo'));
    store = new ClubStore();
    await store.initialize();
    // Autorisation explicite du contexte de test ; aucun accès auto dans l’interface.
    store.admin.set(true);
  });
  afterEach(() => {
    localStorage.removeItem('ciugb-reservations-demo-v2');
    localStorage.removeItem('ciugb-reservation-references-v2');
  });
  it('records a reservation without granting a ticket or QR', async () => {
    const r = await store.reserve(input());
    expect(r.status).toBe('pending_payment');
    expect(r.tickets).toEqual([]);
    expect(r.amount).toBe(1000);
    expect((await store.lookup(r.reference)).tickets).toEqual([]);
    await expectAsync(
      store.authorizedTicket(r.reference, 'forged'),
    ).toBeRejected();
  });
  it('never authenticates an organizer with a local demo password', async () => {
    store.admin.set(false);
    await expectAsync(store.login('anything')).toBeRejected();
    expect(store.admin()).toBeFalse();
    await expectAsync(store.updateReservation('demo-pending', 'validate')).toBeRejected();
  });
  it('unlocks two separate tickets after manual validation only', async () => {
    const r = await store.reserve(input());
    await store.updateReservation(r.id, 'contact');
    expect((await store.lookup(r.reference)).tickets.length).toBe(0);
    await store.updateReservation(r.id, 'validate');
    const paid = await store.lookup(r.reference);
    expect(paid.tickets.length).toBe(2);
    expect(paid.tickets[0].id).not.toBe(paid.tickets[1].id);
    expect(
      (await store.authorizedTicket(r.reference, paid.tickets[0].id)).ticket.id,
    ).toBe(paid.tickets[0].id);
  });
  it('does not duplicate a submitted reservation or a validation', async () => {
    const data = input();
    const r = await store.reserve(data);
    expect((await store.reserve(data)).id).toBe(r.id);
    await store.updateReservation(r.id, 'validate');
    const paid = await store.lookup(r.reference);
    await store.updateReservation(r.id, 'validate');
    expect((await store.lookup(r.reference)).tickets).toEqual(paid.tickets);
  });
  it('refuses a reservation code and blocks reused tickets', async () => {
    expect((await store.verify('DEMO-ATTENTE')).status).toBe('denied');
    await store.checkIn('B-DEMO-VALIDE');
    expect((await store.verify('demo-ticket')).status).toBe('used');
    await expectAsync(store.checkIn('demo-ticket')).toBeRejected();
  });
  it('revokes access and downloads after cancellation', async () => {
    const r = await store.reserve(input());
    await store.updateReservation(r.id, 'validate');
    const paid = await store.lookup(r.reference);
    await store.updateReservation(r.id, 'cancel');
    expect((await store.lookup(r.reference)).tickets).toEqual([]);
    await expectAsync(
      store.authorizedTicket(r.reference, paid.tickets[0].id),
    ).toBeRejected();
  });
  it('refuses invalid quantities and phone numbers', async () => {
    await expectAsync(
      store.reserve({ ...input(), quantity: 0 }),
    ).toBeRejected();
    await expectAsync(
      store.reserve({ ...input(), quantity: 1.5 }),
    ).toBeRejected();
    await expectAsync(
      store.reserve({ ...input(), phone: 'hello' }),
    ).toBeRejected();
  });
});

describe('API connection reliability and loading feedback', () => {
  let fetchApi: jasmine.Spy<typeof fetch>;
  const referencesKey = 'ciugb-reservation-references-v2';
  const demoKey = 'ciugb-reservations-demo-v2';
  const config = {
    configured: true,
    event: {
      name: 'Cinema API',
      dateLabel: '',
      location: '',
      ticketPrice: 500,
      capacity: 120,
      remaining: 119,
    },
  };
  const response = (value: unknown, status = 200): Response => ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    json: () => Promise.resolve(value),
  }) as Response;
  const pending = <T>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((accept) => { resolve = accept; });
    return { promise, resolve };
  };
  const reservation = (): Reservation => ({
    id: 'fb0d475d-9cf8-43d3-8138-9de71a9a16a2',
    reference: 'R-CONNECTION-TEST',
    fullName: 'Awa Test',
    phone: '+221770000000',
    quantity: 1,
    amount: 500,
    status: 'pending_payment',
    createdAt: '2026-12-10T12:00:00Z',
    validatedAt: null,
    contactedAt: null,
    tickets: [],
  });
  const normalResponse = (input: RequestInfo | URL): Promise<Response> => {
    const path = String(input);
    if (path.endsWith('/api/config')) return Promise.resolve(response(config));
    if (path.endsWith('/api/admin-session'))
      return Promise.resolve(response({ authenticated: false }));
    return Promise.reject(new Error(`Unexpected API request: ${path}`));
  };

  beforeEach(() => {
    localStorage.removeItem(referencesKey);
    localStorage.removeItem(demoKey);
    jasmine.clock().install();
    fetchApi = spyOn(window, 'fetch').and.callFake(normalResponse);
  });
  afterEach(() => {
    jasmine.clock().uninstall();
    localStorage.removeItem(referencesKey);
    localStorage.removeItem(demoKey);
  });

  it('shows a slow connection hint after eight seconds and clears it after a response', async () => {
    const configuration = pending<Response>();
    fetchApi.and.callFake((input) => String(input).endsWith('/api/config')
      ? configuration.promise
      : normalResponse(input));
    const store = new ClubStore();
    const initialization = store.initialize();

    expect(store.requestSlow()).toBeFalse();
    jasmine.clock().tick(7_999);
    expect(store.requestSlow()).toBeFalse();
    jasmine.clock().tick(1);
    expect(store.requestSlow()).toBeTrue();

    configuration.resolve(response(config));
    await initialization;
    expect(store.mode()).toBe('live');
    expect(store.requestSlow()).toBeFalse();
    jasmine.clock().tick(90_000);
    expect(store.requestSlow()).toBeFalse();
    expect(fetchApi).toHaveBeenCalledTimes(2);
  });

  it('keeps the slow hint while another slow request is still pending', async () => {
    const store = new ClubStore();
    await store.initialize();
    const firstResponse = pending<Response>();
    const secondResponse = pending<Response>();
    fetchApi.calls.reset();
    fetchApi.and.returnValues(firstResponse.promise, secondResponse.promise);
    const first = store.lookup('R-FIRST', false);
    const second = store.lookup('R-SECOND', false);
    await Promise.resolve();
    expect(fetchApi).toHaveBeenCalledTimes(2);

    jasmine.clock().tick(8_000);
    expect(store.requestSlow()).toBeTrue();
    firstResponse.resolve(response({ ...reservation(), reference: 'R-FIRST' }));
    await first;
    expect(store.requestSlow()).toBeTrue();
    secondResponse.resolve(response({ ...reservation(), reference: 'R-SECOND' }));
    await second;
    expect(store.requestSlow()).toBeFalse();
  });

  it('aborts a stalled request after ninety seconds and clears its loading hint', async () => {
    const store = new ClubStore();
    await store.initialize();
    let requestSignal: AbortSignal | undefined;
    fetchApi.calls.reset();
    fetchApi.and.callFake((_input, options) => new Promise<Response>((_resolve, reject) => {
      requestSignal = options?.signal as AbortSignal;
      requestSignal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }));
    const lookup = store.lookup('R-STALLED', false);
    const failed = expectAsync(lookup).toBeRejectedWithError(
      'Le serveur met trop de temps à répondre. Réessayez dans un instant.',
    );
    await Promise.resolve();

    jasmine.clock().tick(89_999);
    expect(requestSignal?.aborted).toBeFalse();
    expect(store.requestSlow()).toBeTrue();
    jasmine.clock().tick(1);
    await failed;
    expect(requestSignal?.aborted).toBeTrue();
    expect(store.requestSlow()).toBeFalse();
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it('resets a failed startup and shares a single explicit connection retry', async () => {
    fetchApi.and.rejectWith(new TypeError('Network unavailable'));
    const store = new ClubStore();
    await store.initialize();
    // Localhost falls back to the demo; reproduce the production failure state.
    store.mode.set('unavailable');
    store.startupError.set('Previous connection failed.');
    const configuration = pending<Response>();
    fetchApi.calls.reset();
    fetchApi.and.callFake((input) => String(input).endsWith('/api/config')
      ? configuration.promise
      : normalResponse(input));

    const firstRetry = store.retryConnection();
    const concurrentRetry = store.retryConnection();
    expect(firstRetry).toBe(concurrentRetry);
    expect(store.mode()).toBe('loading');
    expect(store.startupError()).toBe('');
    expect(fetchApi).toHaveBeenCalledTimes(1);
    configuration.resolve(response(config));
    await firstRetry;

    expect(store.mode()).toBe('live');
    expect(store.admin()).toBeFalse();
    expect(fetchApi).toHaveBeenCalledTimes(2);
    await store.retryConnection();
    expect(fetchApi).toHaveBeenCalledTimes(2);
  });

  it('never automatically resubmits a reservation after its request times out', async () => {
    const store = new ClubStore();
    await store.initialize();
    fetchApi.calls.reset();
    fetchApi.and.callFake((_input, options) => new Promise<Response>((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }));
    const input: ReservationInput = {
      fullName: 'Awa Test', phone: '+221770000000', quantity: 1,
      requestId: crypto.randomUUID(),
    };
    const failed = expectAsync(store.reserve(input)).toBeRejectedWithError(
      'Le serveur met trop de temps à répondre. Réessayez dans un instant.',
    );
    await Promise.resolve();
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(fetchApi.calls.mostRecent().args[0]).toContain('/api/reservations');
    expect(fetchApi.calls.mostRecent().args[1]?.method).toBe('POST');

    jasmine.clock().tick(90_000);
    await failed;
    jasmine.clock().tick(90_000);
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(store.myOrders()).toEqual([]);
    expect(store.requestSlow()).toBeFalse();
  });

  it('preserves cached reservations on a transient refresh failure and recovers on retry', async () => {
    const saved = reservation();
    localStorage.setItem(referencesKey, JSON.stringify([saved.reference]));
    fetchApi.and.callFake((input) => String(input).endsWith('/api/reservation')
      ? Promise.resolve(response(saved))
      : normalResponse(input));
    const store = new ClubStore();
    await store.initialize();
    expect(store.myOrders()).toEqual([saved]);

    fetchApi.calls.reset();
    fetchApi.and.resolveTo(response({ error: 'Service temporarily unavailable.' }, 503));
    const firstRefresh = store.refreshMine();
    const concurrentRefresh = store.refreshMine();
    expect(firstRefresh).toBe(concurrentRefresh);
    await firstRefresh;
    expect(store.myOrders()).toEqual([saved]);
    expect(store.myOrdersError()).toContain('Impossible d’actualiser');
    expect(fetchApi).toHaveBeenCalledTimes(1);

    const contacted = { ...saved, contactedAt: '2026-12-10T13:00:00Z' };
    fetchApi.and.resolveTo(response(contacted));
    await store.refreshMine();
    expect(store.myOrders()).toEqual([contacted]);
    expect(store.myOrdersError()).toBe('');
  });

  it('keeps a newly consulted reservation when an older background refresh finishes', async () => {
    const saved = reservation();
    const newlyConsulted = {
      ...reservation(),
      id: '11e3170a-47c6-456e-854b-989e85db2648',
      reference: 'R-NEWLY-CONSULTED',
      fullName: 'Fatou Test',
    };
    localStorage.setItem(referencesKey, JSON.stringify([saved.reference]));
    fetchApi.and.callFake((input) => String(input).endsWith('/api/reservation')
      ? Promise.resolve(response(saved))
      : normalResponse(input));
    const store = new ClubStore();
    await store.initialize();
    const backgroundResponse = pending<Response>();
    fetchApi.calls.reset();
    fetchApi.and.returnValues(
      backgroundResponse.promise,
      Promise.resolve(response(newlyConsulted)),
    );

    const backgroundRefresh = store.refreshMine();
    await Promise.resolve();
    expect(fetchApi).toHaveBeenCalledTimes(1);
    await store.lookup(newlyConsulted.reference);
    expect(store.myOrders()).toEqual([newlyConsulted, saved]);

    backgroundResponse.resolve(response(saved));
    await backgroundRefresh;
    expect(store.myOrders()).toEqual([newlyConsulted, saved]);
    expect(store.myOrdersError()).toBe('');
    expect(fetchApi).toHaveBeenCalledTimes(2);
  });

  it('keeps a newer explicit lookup instead of an older background status for the same reservation', async () => {
    const saved = reservation();
    const newlyValidated: Reservation = {
      ...saved,
      status: 'validated',
      validatedAt: '2026-12-10T14:00:00Z',
      tickets: [{
        id: 'e3e55d24-cc03-4eec-b20f-cccf05645898',
        code: 'B-NEWLY-VALIDATED',
        checkedInAt: null,
      }],
    };
    localStorage.setItem(referencesKey, JSON.stringify([saved.reference]));
    fetchApi.and.callFake((input) => String(input).endsWith('/api/reservation')
      ? Promise.resolve(response(saved))
      : normalResponse(input));
    const store = new ClubStore();
    await store.initialize();
    const backgroundResponse = pending<Response>();
    fetchApi.calls.reset();
    fetchApi.and.returnValues(
      backgroundResponse.promise,
      Promise.resolve(response(newlyValidated)),
    );

    const backgroundRefresh = store.refreshMine();
    await Promise.resolve();
    expect(fetchApi).toHaveBeenCalledTimes(1);
    await store.lookup(saved.reference);
    expect(store.myOrders()).toEqual([newlyValidated]);

    backgroundResponse.resolve(response(saved));
    await backgroundRefresh;
    expect(store.myOrders()).toEqual([newlyValidated]);
    expect(store.myOrders()[0].tickets[0].id).toBe(newlyValidated.tickets[0].id);
    expect(store.myOrdersError()).toBe('');
    expect(fetchApi).toHaveBeenCalledTimes(2);
  });
});
