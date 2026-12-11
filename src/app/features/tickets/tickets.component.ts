import {
  Component,
  HostListener,
  OnDestroy,
  inject,
  signal,
  effect,
  untracked,
  computed,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { ClubStore } from '../../services/club-store.service';
import { CredentialComponent } from '../../shared/credential.component';
import { IconComponent } from '../../shared/icon.component';
import { LoadingIndicatorComponent } from '../../shared/loading-indicator.component';
@Component({
  selector: 'app-tickets',
  imports: [RouterLink, FormsModule, CredentialComponent, IconComponent, LoadingIndicatorComponent],
  template: `
    <section class="section-shell page-intro">
      <p class="eyebrow">VOTRE ESPACE</p>
      <h1>La suite de<br /><span class="text-red">votre réservation.</span></h1>
      <p>
        Le club confirme votre paiement, puis votre billet devient disponible
        ici.
      </p>
    </section>
    <section class="section-shell tickets-section">
      <form class="panel lookup-form" (ngSubmit)="lookup()">
        <div>
          <label for="booking-code"
            >Retrouver une réservation avec son code</label
          ><input
            id="booking-code"
            name="reference"
            [(ngModel)]="reference"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            placeholder="R-…"
            required
          />
        </div>
        <button class="button" type="submit" [disabled]="busy() || store.mode() === 'loading' || store.mode() === 'unavailable'">
          @if (searching()) {
            <app-loading label="Recherche…" [announce]="false" />
          } @else {
            Consulter <app-icon name="Search" [size]="18" />
          }
        </button>
      </form>
      @if (error()) {
        <p class="error-banner" role="alert">{{ error() }}</p>
      } @else if (store.myOrdersError()) {
        <p class="error-banner" role="alert">{{ store.myOrdersError() }}</p>
      }
      <div class="section-heading">
        <h2 class="small-heading">Mes réservations</h2>
        <button class="text-link" (click)="refresh()" [disabled]="busy() || store.mode() === 'loading' || store.mode() === 'unavailable'">
          @if (refreshing()) {
            <app-loading label="Actualisation…" [announce]="false" />
          } @else {
            Actualiser le statut <app-icon name="ArrowRight" [size]="17" />
          }
        </button>
      </div>
      @if ((loading() || store.mode() === 'loading') && !store.myOrders().length) {
        <div class="panel"><app-loading label="Chargement de vos réservations…" /></div>
      } @else if (store.myOrders().length) {
        <div class="reservation-list">
          @for (reservation of store.myOrders(); track reservation.id) {
            <app-credential [reservation]="reservation" />
          }
        </div>
      } @else if (!error() && !store.myOrdersError() && store.mode() !== 'unavailable') {
        <div class="empty-state">
          <app-icon name="Ticket" [size]="44" />
          <h2>Le prochain frisson vous attend.</h2>
          <p>
            Réservez une place ou retrouvez votre dossier avec le code reçu à la
            réservation.
          </p>
          <a routerLink="/commander" class="button"
            >Réserver ma place <app-icon name="ArrowUpRight"
          /></a>
        </div>
      }
      <p class="small muted">
        Le code de réservation permet de retrouver votre dossier sur un autre
        appareil. Conservez-le et ne le partagez pas publiquement. Aucun email
        n’est demandé.
      </p>
    </section>
  `,
})
export class TicketsComponent implements OnDestroy {
  readonly store = inject(ClubStore);
  reference = '';
  readonly error = signal('');
  readonly searching = signal(false);
  readonly refreshing = signal(false);
  readonly busy = computed(() => this.searching() || this.refreshing());
  readonly loading = signal(true);
  private refreshTask?: Promise<void>;
  private timer = setInterval(() => {
    if (!document.hidden) void this.refresh(false);
  }, 20000);
  constructor() {
    void this.refresh();
    effect(() => {
      const mode = this.store.mode();
      if (mode === 'live' || mode === 'demo') untracked(() => void this.refresh(false));
    });
  }
  async refresh(showLoading = true): Promise<void> {
    if (this.searching()) return;
    if (showLoading) {
      this.refreshing.set(true);
      this.error.set('');
    }
    try {
      this.refreshTask ??= this.refreshOrders().finally(() => { this.refreshTask = undefined; });
      await this.refreshTask;
    } catch {
      this.error.set('Impossible d’actualiser. Réessayez.');
    } finally {
      this.loading.set(false);
      if (showLoading) this.refreshing.set(false);
    }
  }
  private async refreshOrders(): Promise<void> {
    await this.store.initialize();
    await this.store.refreshMine();
  }
  async lookup(): Promise<void> {
    if (this.busy()) return;
    this.searching.set(true);
    this.error.set('');
    try {
      await this.store.lookup(this.reference);
      this.reference = '';
    } catch (error) {
      this.error.set(
        error instanceof Error ? error.message : 'Réservation introuvable.',
      );
    } finally {
      this.searching.set(false);
    }
  }
  @HostListener('window:focus') onFocus(): void {
    void this.refresh(false);
  }
  ngOnDestroy(): void {
    clearInterval(this.timer);
  }
}
