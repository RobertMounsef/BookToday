export const DEMO_CLINIC_ID = '10000000-0000-4000-8000-000000000001';
export const DEMO_VISIBLE_SLOTS = 10;

export const DEMO_SERVICES = [
  { id: '20000000-0000-4000-8000-000000000001', name: 'Intake' },
  { id: '20000000-0000-4000-8000-000000000002', name: 'Follow-up' },
  { id: '20000000-0000-4000-8000-000000000003', name: 'Consultation' },
] as const;

export const DEMO_LOGINS = {
  patient: { email: 'ada.patient@booktoday.local', password: 'demo-patient' },
  staff: { email: 'staff@booktoday.local', password: 'demo-staff' },
} as const;
