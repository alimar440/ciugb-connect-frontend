import { Injectable, computed, signal } from '@angular/core';
import {
  AccessResult,
  EventConfig,
  Reservation,
  ReservationInput,
  Ticket,
} from '../models/domain';
import { CINEMA } from '../core/catalog';
import { createDemoReservations } from '../core/demo-data';
import { inspectAccess, validateReservation } from '../core/reservation-rules';
import { apiUrl } from '../core/api';

const DEMO_KEY = 'ciugb-reservations-demo-v2';
const REFERENCES_KEY = 'ciugb-reservation-references-v2';
const REQUEST_TIMEOUT_MS = 90_000;
const SLOW_REQUEST_MS = 8_000;

class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}
@Injectable({ providedIn: 'root' })
export class ClubStore {
  readonly mode = signal<'loading' | 'demo' | 'live' | 'unavailable'>(
    'loading',
  );
  readonly event = signal<EventConfig>({ ...CINEMA });
  readonly admin = signal(false);
  readonly orders = signal<Reservation[]>([]);
  readonly myOrders = signal<Reservation[]>([]);
  readonly toast = signal('');
  readonly startupError = signal('');
  readonly myOrdersError = signal('');
  private readonly slowRequests = signal(0);
  readonly requestSlow = computed(() => this.slowRequests() > 0);
  private refs = this.readReferences();
  private initialization?: Promise<void>;
  private mineRefresh?: Promise<void>;
  private toastTimer?: ReturnType<typeof setTimeout>;
  private readonly demoRequests = new Map<string, string>();
  readonly remaining = computed(() =>
    this.mode() === 'demo'
      ? Math.max(
          0,
          this.event().capacity -
            this.orders()
              .filter((r) => r.status !== 'cancelled')
              .reduce((n, r) => n + r.quantity, 0),
        )
      : this.event().remaining,
  );

  initialize(): Promise<void> {
    return (this.initialization ??= this.start());
  }
  retryConnection(): Promise<void> {
    if (this.mode() === 'unavailable') {
      this.startupError.set('');
      this.mode.set('loading');
      this.initialization = undefined;
    }
    return this.initialize();
  }
  private async start(): Promise<void> {
    try {
      const config = await this.request<{
        configured: boolean;
        event: EventConfig;
      }>('/api/config');
      // The catalogue controls public event details.
      // Keep price, capacity and remaining places supplied live by the API.
      this.event.set({
        ...config.event,
        name: CINEMA.name,
        dateLabel: CINEMA.dateLabel,
        location: CINEMA.location,
      });
      if (!config.configured)
        throw new Error(
          'Les réservations ne sont pas encore ouvertes. Réessayez plus tard ou contactez le club.',
        );
      this.mode.set('live');
    } catch (error) {
      if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
        this.mode.set('demo');
        this.admin.set(false);
        try {
          const stored = JSON.parse(localStorage.getItem(DEMO_KEY) ?? 'null');
          this.orders.set(
            this.validDemo(stored) ? stored : createDemoReservations(),
          );
        } catch {
          this.orders.set(createDemoReservations());
        }
        await this.refreshMine();
      } else {
        this.mode.set('unavailable');
        this.startupError.set(
          error instanceof Error
            ? error.message
            : 'Service momentanément indisponible.',
        );
      }
    }
    if (this.mode() === 'live') {
      // A session check must not close public bookings when configuration loaded.
      try {
        const session = await this.request<{ authenticated: boolean }>(
          '/api/admin-session',
        );
        this.admin.set(session.authenticated);
      } catch {
        this.admin.set(false);
      }
      await this.refreshMine();
    }
  }
  private validDemo(value: unknown): value is Reservation[] {
    return (
      Array.isArray(value) &&
      value.every(
        (r) =>
          r &&
          typeof r.reference === 'string' &&
          typeof r.fullName === 'string' &&
          Array.isArray(r.tickets) &&
          ['pending_payment', 'validated', 'cancelled'].includes(r.status),
      )
    );
  }
  private readReferences(): string[] {
    try {
      const value: unknown = JSON.parse(
        localStorage.getItem(REFERENCES_KEY) ?? '[]',
      );
      return Array.isArray(value)
        ? value.filter((r): r is string => typeof r === 'string').slice(0, 100)
        : [];
    } catch {
      return [];
    }
  }
  private remember(reference: string): void {
    this.refs = [...new Set([reference, ...this.refs])].slice(0, 100);
    try {
      localStorage.setItem(REFERENCES_KEY, JSON.stringify(this.refs));
    } catch {
      this.notify(
        'Conservez votre code de réservation : ce navigateur ne peut pas le mémoriser.',
      );
    }
  }
  private saveDemo(orders: Reservation[]): void {
    try {
      localStorage.setItem(DEMO_KEY, JSON.stringify(orders));
    } catch {
      throw new Error(
        'Stockage local indisponible. La démonstration ne peut pas enregistrer cette modification.',
      );
    }
    this.orders.set(orders);
  }
  private syncDemo(): void {
    try {
      const value: unknown = JSON.parse(
        localStorage.getItem(DEMO_KEY) ?? 'null',
      );
      if (this.validDemo(value)) this.orders.set(value);
    } catch {
      /* Garder le dernier état valide. */
    }
  }
  private async request<T>(
    url: string,
    body?: unknown,
    method = body === undefined ? 'GET' : 'POST',
  ): Promise<T> {
    const controller = new AbortController();
    let slow = false;
    const slowTimer = setTimeout(() => {
      slow = true;
      this.slowRequests.update((count) => count + 1);
    }, SLOW_REQUEST_MS);
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(apiUrl(url), {
        method,
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (response.status === 401) this.admin.set(false);
      const type = response.headers.get('content-type') ?? '';
      if (!type.includes('application/json'))
        throw new ApiError('Le service de réservation est momentanément indisponible. Réessayez dans un instant.', response.status);
      const value = await response.json();
      if (!response.ok) {
        throw new ApiError(
          typeof value?.error === 'string'
            ? value.error
            : 'La demande a échoué. Réessayez.',
          response.status,
        );
      }
      return value as T;
    } catch (error) {
      if (controller.signal.aborted)
        throw new Error('Le serveur met trop de temps à répondre. Réessayez dans un instant.');
      if (error instanceof TypeError)
        throw new Error('Connexion au service impossible. Vérifiez votre connexion et réessayez.');
      throw error;
    } finally {
      clearTimeout(slowTimer);
      clearTimeout(timeout);
      if (slow) this.slowRequests.update((count) => count - 1);
    }
  }
  notify(message: string): void {
    clearTimeout(this.toastTimer);
    this.toast.set(message);
    this.toastTimer = setTimeout(() => this.toast.set(''), 6000);
  }

  async reserve(raw: ReservationInput): Promise<Reservation> {
    await this.initialize();
    const input = validateReservation(raw);
    let reservation: Reservation;
    if (this.mode() === 'demo') {
      this.syncDemo();
      const prior = this.demoRequests.get(input.requestId);
      const existing = this.orders().find((r) => r.reference === prior);
      if (existing) return existing;
      if (input.quantity > this.remaining())
        throw new Error('Il ne reste pas assez de places.');
      reservation = {
        id: crypto.randomUUID(),
        reference: `R-${crypto.randomUUID().replace(/-/g, '').toUpperCase()}`,
        fullName: input.fullName,
        phone: input.phone,
        quantity: input.quantity,
        amount: input.quantity * this.event().ticketPrice,
        status: 'pending_payment',
        createdAt: new Date().toISOString(),
        validatedAt: null,
        contactedAt: null,
        tickets: [],
      };
      this.saveDemo([reservation, ...this.orders()]);
      this.demoRequests.set(input.requestId, reservation.reference);
    } else {
      if (this.mode() !== 'live')
        throw new Error(
          this.startupError() ||
            'Les réservations ne sont pas encore ouvertes.',
        );
      reservation = await this.request<Reservation>('/api/reservations', input);
    }
    this.remember(reservation.reference);
    this.cacheReservation(reservation);
    return reservation;
  }
  async lookup(reference: string, remember = true): Promise<Reservation> {
    await this.initializeIfNeeded();
    const code = reference.trim().toUpperCase();
    let reservation: Reservation;
    if (this.mode() === 'demo') {
      this.syncDemo();
      const found = this.orders().find(
        (r) => r.reference.toUpperCase() === code,
      );
      if (!found)
        throw new Error('Réservation introuvable. Vérifiez votre code.');
      reservation = structuredClone(found);
    } else {
      if (this.mode() !== 'live')
        throw new Error(this.startupError() || 'Service indisponible.');
      reservation = await this.request<Reservation>('/api/reservation', {
        reference: code,
      });
    }
    if (reservation.status !== 'validated')
      reservation = { ...reservation, tickets: [] };
    if (remember) {
      this.remember(reservation.reference);
      this.cacheReservation(reservation);
    }
    return reservation;
  }
  private cacheReservation(reservation: Reservation): void {
    this.myOrders.update((orders) => [reservation, ...orders.filter((r) => r.reference !== reservation.reference)]);
  }
  private async initializeIfNeeded(): Promise<void> {
    if (this.mode() === 'loading') await this.initialize();
  }
  refreshMine(): Promise<void> {
    return (this.mineRefresh ??= this.loadMine().finally(() => {
      this.mineRefresh = undefined;
    }));
  }
  private async loadMine(): Promise<void> {
    this.myOrdersError.set('');
    if (this.mode() === 'demo') {
      this.syncDemo();
      this.myOrders.set(
        this.orders()
          .filter((r) => this.refs.includes(r.reference))
          .map((r) => (r.status === 'validated' ? r : { ...r, tickets: [] })),
      );
      return;
    }
    if (this.mode() !== 'live') return;
    const initial = new Map(this.myOrders().map((r) => [r.reference, r]));
    const reservations = new Map(initial);
    for (const ref of this.refs) {
      try {
        reservations.set(ref, await this.lookup(ref, false));
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          reservations.delete(ref);
          continue;
        }
        this.myOrdersError.set('Impossible d’actualiser vos réservations pour le moment. Réessayez dans un instant.');
        break;
      }
    }
    const current = new Map(this.myOrders().map((r) => [r.reference, r]));
    this.myOrders.set(this.refs.flatMap((ref) => {
      // An explicit lookup/reservation completed while this refresh was pending.
      // Keep that newer result instead of overwriting it with a background read.
      const latest = current.get(ref);
      const reservation = latest && latest !== initial.get(ref)
        ? latest
        : reservations.get(ref);
      return reservation ? [reservation] : [];
    }));
  }
  async login(password: string): Promise<void> {
    await this.retryConnection();
    if (this.mode() !== 'live') throw new Error('Le serveur de connexion n’est pas disponible. Aucun accès administrateur n’a été ouvert. Réessayez plus tard.');
    const session = await this.request<{ authenticated: boolean }>('/api/admin-session', { password });
    if (session.authenticated !== true) throw new Error('Connexion non autorisée. Vérifiez vos identifiants.');
    this.admin.set(true);
  }
  async logout(): Promise<void> {
    if (this.mode() === 'live')
      await this.request('/api/admin-session', {}, 'DELETE');
    this.admin.set(false);
    this.orders.set([]);
  }
  async loadAdmin(): Promise<void> {
    await this.initialize();
    if (!this.admin()) return;
    if (this.mode() === 'demo') {
      this.syncDemo();
      return;
    }
    this.orders.set(
      await this.request<Reservation[]>('/api/admin-reservations'),
    );
  }
  async updateReservation(
    id: string,
    action: 'contact' | 'validate' | 'cancel',
  ): Promise<void> {
    if (!this.admin())
      throw new Error('Connectez-vous à l’espace organisateur.');
    if (this.mode() === 'demo') {
      this.syncDemo();
      const reservation = this.orders().find((r) => r.id === id);
      if (!reservation) throw new Error('Réservation introuvable.');
      if (action === 'validate' && reservation.status === 'cancelled')
        throw new Error('Une réservation annulée ne peut plus être validée.');
      if (action === 'validate' && reservation.status === 'validated') return;
      if (action === 'cancel' && reservation.tickets.some((t) => t.checkedInAt))
        throw new Error('Un billet déjà utilisé ne peut pas être annulé.');
      const now = new Date().toISOString();
      const next =
        action === 'contact'
          ? { ...reservation, contactedAt: now }
          : action === 'cancel'
            ? { ...reservation, status: 'cancelled' as const, tickets: [] }
            : {
                ...reservation,
                status: 'validated' as const,
                validatedAt: now,
                tickets: Array.from({ length: reservation.quantity }, () => {
                  const id = crypto.randomUUID();
                  return {
                    id,
                    code: `B-${id.replace(/-/g, '').slice(0, 12).toUpperCase()}`,
                    checkedInAt: null,
                  };
                }),
              };
      this.saveDemo(this.orders().map((r) => (r.id === id ? next : r)));
    } else await this.request('/api/admin-reservation', { id, action });
    let refreshFailed = false;
    try {
      await this.loadAdmin();
    } catch {
      refreshFailed = true;
    }
    await this.refreshMine();
    this.notify(
      (action === 'validate'
        ? 'Paiement confirmé. Le billet peut maintenant être consulté et téléchargé.'
        : action === 'contact'
          ? 'Contact enregistré.'
          : 'Réservation annulée.') +
      (refreshFailed ? ' Actualisez la liste pour voir la modification.' : ''),
    );
  }
  async verify(code: string): Promise<AccessResult> {
    await this.initialize();
    if (!this.admin())
      throw new Error('Connectez-vous pour contrôler les billets.');
    if (this.mode() === 'demo') {
      this.syncDemo();
      return inspectAccess(this.orders(), code);
    }
    return this.request<AccessResult>('/api/admin-scan', {
      code,
      confirm: false,
    });
  }
  async checkIn(code: string): Promise<AccessResult> {
    if (this.mode() === 'demo') {
      const result = await this.verify(code);
      if (result.status !== 'valid') throw new Error(result.title);
      this.saveDemo(
        this.orders().map((r) => ({
          ...r,
          tickets: r.tickets.map((t) =>
            t.id === result.ticketId
              ? { ...t, checkedInAt: new Date().toISOString() }
              : t,
          ),
        })),
      );
      return this.verify(code);
    }
    const result = await this.request<AccessResult>('/api/admin-scan', {
      code,
      confirm: true,
    });
    try {
      await this.loadAdmin();
    } catch {
      this.notify('Entrée enregistrée. La liste des réservations sera à actualiser.');
    }
    return result;
  }
  async authorizedTicket(
    reference: string,
    ticketId: string,
  ): Promise<{ reservation: Reservation; ticket: Ticket }> {
    const reservation = await this.lookup(reference, false);
    const ticket = reservation.tickets.find((t) => t.id === ticketId);
    if (reservation.status !== 'validated' || !ticket)
      throw new Error(
        'Le billet sera disponible après confirmation du paiement par le club.',
      );
    return { reservation, ticket };
  }
}
