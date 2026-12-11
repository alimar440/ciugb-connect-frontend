import { Component, input } from '@angular/core';

@Component({
  selector: 'app-loading',
  template: `
    <span class="loading-indicator" [attr.role]="announce() ? 'status' : null">
      <span class="loading-spinner" aria-hidden="true"></span>
      <span>{{ label() }}</span>
    </span>
  `,
  styles: `
    :host {
      display: inline-flex;
      vertical-align: middle;
    }
    .loading-indicator {
      display: inline-flex;
      align-items: center;
      gap: 0.6em;
      line-height: 1.5;
    }
    .loading-spinner {
      flex: 0 0 auto;
      box-sizing: border-box;
      width: 1em;
      height: 1em;
      border: 2px solid currentColor;
      border-right-color: transparent;
      border-radius: 50%;
      animation: loading-spin 800ms linear infinite;
    }
    @keyframes loading-spin {
      to { transform: rotate(360deg); }
    }
    @media (prefers-reduced-motion: reduce) {
      .loading-spinner { animation: none; }
    }
  `,
})
export class LoadingIndicatorComponent {
  readonly label = input('Chargement…');
  // A button supplies its own accessible name; avoid a nested status role there.
  readonly announce = input(true);
}
