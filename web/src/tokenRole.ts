export function roleOf(token: string): 'patient' | 'staff' {
  const part = token.split('.')[1] ?? '';
  const padded = part.replace(/-/g, '+').replace(/_/g, '/');
  const payload = JSON.parse(atob(padded)) as { role?: string };
  return payload.role === 'staff' ? 'staff' : 'patient';
}
