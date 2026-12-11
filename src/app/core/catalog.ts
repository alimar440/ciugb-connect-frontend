import { EventConfig } from '../models/domain';
export const CINEMA_SCHEDULE = {
  day: '12',
  month: 'DÉCEMBRE',
  dateLabel: '12 décembre',
  time: '21h30',
  startsAt: '2026-12-12T21:30:00Z',
} as const;
export const CINEMA: EventConfig = {
  name: 'Soirée cinéma du Weekend Tech',
  dateLabel: `${CINEMA_SCHEDULE.dateLabel} · ${CINEMA_SCHEDULE.time}`,
  location: '',
  ticketPrice: 500,
  capacity: 120,
  remaining: 120,
};
export const STATUS_LABELS = {
  pending_payment: 'En attente de paiement',
  validated: 'Billet validé',
  cancelled: 'Réservation annulée',
} as const;
