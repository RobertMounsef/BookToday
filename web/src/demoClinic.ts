export const DEMO_CLINIC_ID = '10000000-0000-4000-8000-000000000001';
export const DEMO_VISIBLE_SLOTS = 10;

export const DEMO_SERVICES = [
  { id: '20000000-0000-4000-8000-000000000001', name: 'Intake' },
  { id: '20000000-0000-4000-8000-000000000002', name: 'Follow-up' },
  { id: '20000000-0000-4000-8000-000000000003', name: 'Consultation' },
] as const;

export const DEMO_LOGINS = {
  patient: { email: 'ada.patient@booktoday.local', password: 'demo-patient' },
  ben: { email: 'ben.patient@booktoday.local', password: 'demo-patient' },
  staff: { email: 'staff@booktoday.local', password: 'demo-staff' },
} as const;

export const DEMO_PATIENTS = [
  { id: '40000000-0000-4000-8000-000000000002', name: 'Ada' },
  { id: '40000000-0000-4000-8000-000000000003', name: 'Ben' },
] as const;

export function patientName(patientId: string): string {
  return (
    DEMO_PATIENTS.find((patient) => patient.id === patientId)?.name ?? patientId
  );
}

export function serviceName(serviceId: string): string {
  return (
    DEMO_SERVICES.find((service) => service.id === serviceId)?.name ?? serviceId
  );
}

export const DEMO_PRACTITIONERS = [
  { id: '30000000-0000-4000-8000-000000000001', name: 'Nora Chen' },
  { id: '30000000-0000-4000-8000-000000000002', name: 'Jonah Blake' },
  { id: '30000000-0000-4000-8000-000000000003', name: 'Maya Singh' },
] as const;

export function practitionerName(practitionerId: string): string {
  return (
    DEMO_PRACTITIONERS.find(
      (practitioner) => practitioner.id === practitionerId,
    )?.name ?? practitionerId
  );
}
