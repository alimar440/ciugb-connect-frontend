import { EventConfig } from '../models/domain';
export const CINEMA_SCHEDULE = {
  day: '19',
  month: 'DÉCEMBRE',
  dateLabel: '19 décembre',
  time: '21h30',
  startsAt: '2026-12-19T21:30:00Z',
} as const;
export const CINEMA_FILM = 'Obsession';
export const CINEMA: EventConfig = {
  name: 'Soirée cinéma du Weekend Tech',
  dateLabel: `${CINEMA_SCHEDULE.dateLabel} · ${CINEMA_SCHEDULE.time}`,
  location: 'Amphi B',
  ticketPrice: 500,
  capacity: 120,
  remaining: 120,
};
export const STATUS_LABELS = {
  pending_payment: 'En attente de paiement',
  validated: 'Billet validé',
  cancelled: 'Réservation annulée',
} as const;
