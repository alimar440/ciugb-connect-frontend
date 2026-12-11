import { Component, inject } from '@angular/core';
import { ClubStore } from '../services/club-store.service';
import { LoadingIndicatorComponent } from './loading-indicator.component';

@Component({
  selector: 'app-connection-status',
  imports: [LoadingIndicatorComponent],
  template: `
    @if (store.mode() === 'loading' || store.requestSlow()) {
      <div class="connection-status">
        <app-loading [label]="store.requestSlow() ? 'Le service prend un peu de temps…' : 'Connexion au service de réservation…'" />
        @if (store.requestSlow()) {
          <p>Le serveur peut être en cours de démarrage. Cela peut prendre environ une minute.</p>
        }
      </div>
    } @else if (store.mode() === 'unavailable') {
      <div class="connection-status connection-error">
        <p role="alert">{{ store.startupError() || 'Le service de réservation est momentanément indisponible.' }}</p>
        <button type="button" class="button button-small" (click)="store.retryConnection()">Réessayer la connexion</button>
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .connection-status {
      margin: 0 auto;
      padding: 16px 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 8px 24px;
      color: var(--paper);
      background: var(--surface-secondary);
      border-bottom: 1px solid var(--line-strong);
      font-size: 13px;
    }
    p { margin: 0; line-height: 1.6; }
    .connection-error { color: var(--accent-text); }
    @media (max-width: 600px) {
      .connection-status { justify-content: flex-start; padding-inline: 20px; }
    }
  `,
})
export class ConnectionStatusComponent {
  readonly store = inject(ClubStore);
}
