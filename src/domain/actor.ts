// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

export type Actor = {
  id: string;
  role: 'patient' | 'staff';
  clinicId: string;
};
