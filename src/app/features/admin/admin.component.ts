import { ChangeDetectorRef, Component, ElementRef, OnDestroy, computed, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ClubStore } from '../../services/club-store.service';
import { IconComponent } from '../../shared/icon.component';
import { AdminGateComponent } from '../../shared/admin-gate.component';
import { Reservation } from '../../models/domain';
import { STATUS_LABELS } from '../../core/catalog';
import { LoadingIndicatorComponent } from '../../shared/loading-indicator.component';
@Component({
  selector: 'app-admin',
  imports: [
    FormsModule,
    DatePipe,
    DecimalPipe,
    RouterLink,
    IconComponent,
    AdminGateComponent,
    LoadingIndicatorComponent,
  ],
  templateUrl: './admin.component.html',
  styleUrl: './admin.component.scss',
})
export class AdminComponent implements OnDestroy {
  readonly store = inject(ClubStore);
  readonly labels = STATUS_LABELS;
  readonly status = signal('all');
  readonly search = signal('');
  readonly error = signal('');
  readonly loading = signal(false);
  readonly busy = signal('');
  readonly confirmation = signal<Reservation | null>(null);
  readonly paymentError = signal('');
  private readonly paymentDialog = viewChild<ElementRef<HTMLDialogElement>>('paymentDialog');
  private readonly bookingsTitle = viewChild<ElementRef<HTMLHeadingElement>>('bookingsTitle');
  private readonly changeDetector = inject(ChangeDetectorRef);
  private previousBodyOverflow?: string;
  private focusFrame?: number;
  readonly filtered = computed(() =>
    this.store
      .orders()
      .filter(
        (r) =>
          (this.status() === 'all' || r.status === this.status()) &&
          `${r.fullName} ${r.phone} ${r.reference}`
            .toLocaleLowerCase()
            .includes(this.search().trim().toLocaleLowerCase()),
      ),
  );
  readonly stats = computed(() => [
    {
      label: 'À contacter / régler',
      value: this.store.orders().filter((r) => r.status === 'pending_payment')
        .length,
      suffix: 'réservations en attente',
      icon: 'CalendarDays' as const,
    },
    {
      label: 'Billets validés',
      value: this.store
        .orders()
        .filter((r) => r.status === 'validated')
        .reduce((n, r) => n + r.quantity, 0),
      suffix: 'après confirmation du paiement',
      icon: 'Ticket' as const,
    },
    {
      label: 'Paiements confirmés',
      value: this.store
        .orders()
        .filter((r) => r.status === 'validated')
        .reduce((n, r) => n + r.amount, 0),
      suffix: 'FCFA · reçus par le club',
      icon: 'Check' as const,
    },
    {
      label: 'Entrées validées',
      value: this.store
        .orders()
        .reduce((n, r) => n + r.tickets.filter((t) => t.checkedInAt).length, 0),
      suffix: 'soirée du Weekend Tech',
      icon: 'Users' as const,
    },
  ]);
  constructor() {
    effect(() => {
      if (this.store.admin()) void this.load();
      else this.closePaymentConfirmation(true);
    });
  }
  openPaymentConfirmation(reservation: Reservation): void {
    if (this.busy() || !this.store.admin() || reservation.status !== 'pending_payment') return;
    this.paymentError.set('');
    this.confirmation.set(reservation);
    this.changeDetector.detectChanges();
    const dialog = this.paymentDialog()?.nativeElement;
    if (!dialog || dialog.open || !dialog.isConnected) return;
    dialog.showModal();
    this.previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  closePaymentConfirmation(force = false): void {
    if (!force && this.busy()) return;
    this.paymentDialog()?.nativeElement.close();
    this.confirmation.set(null);
    this.paymentError.set('');
    if (this.previousBodyOverflow !== undefined) {
      document.body.style.overflow = this.previousBodyOverflow;
      this.previousBodyOverflow = undefined;
    }
  }
  cancelPaymentConfirmation(event: Event): void {
    event.preventDefault();
    this.closePaymentConfirmation();
  }
  trapPaymentFocus(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return;
    const dialog = this.paymentDialog()?.nativeElement;
    if (!dialog?.open) return;
    const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (!first) {
      event.preventDefault();
      dialog.focus();
    } else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
  dismissPaymentBackdrop(event: MouseEvent): void {
    const dialog = this.paymentDialog()?.nativeElement;
    if (!dialog || event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) {
      this.closePaymentConfirmation();
    }
  }
  async confirmPayment(): Promise<void> {
    const reservation = this.confirmation();
    if (reservation) await this.action(reservation, 'validate');
  }
  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      await this.store.loadAdmin();
    } catch (error) {
      this.error.set(
        error instanceof Error ? error.message : 'Chargement impossible.',
      );
    } finally {
      this.loading.set(false);
    }
  }
  async action(
    reservation: Reservation,
    action: 'contact' | 'validate' | 'cancel',
  ): Promise<void> {
    if (this.busy()) return;
    const confirmingPayment = action === 'validate' && this.confirmation()?.id === reservation.id;
    this.busy.set(reservation.id);
    if (confirmingPayment) this.paymentError.set('');
    else this.error.set('');
    try {
      await this.store.updateReservation(reservation.id, action);
      if (confirmingPayment) {
        this.closePaymentConfirmation(true);
        this.focusFrame = requestAnimationFrame(() => this.bookingsTitle()?.nativeElement.focus());
      }
    } catch (error) {
      (confirmingPayment ? this.paymentError : this.error).set(
        error instanceof Error ? error.message : 'Modification impossible.',
      );
      if (confirmingPayment) {
        this.changeDetector.detectChanges();
        this.paymentDialog()?.nativeElement.querySelector<HTMLElement>('[role="alert"]')?.focus();
      }
    } finally {
      this.busy.set('');
    }
  }
  whatsapp(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    return `https://wa.me/${digits.length === 9 ? '221' + digits : digits}`;
  }
  async logout(): Promise<void> {
    try {
      await this.store.logout();
    } catch {
      this.error.set('Déconnexion impossible. Réessayez.');
    }
  }
  ngOnDestroy(): void {
    if (this.focusFrame !== undefined) cancelAnimationFrame(this.focusFrame);
    this.closePaymentConfirmation(true);
  }
}
