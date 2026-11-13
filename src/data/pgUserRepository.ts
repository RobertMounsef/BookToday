// Requests travel interface -> domain -> data. SQL stays in this folder.

import pg from 'pg';
import type { UserRecord, UserRepository } from '../domain/userRepository';

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  role: string;
  clinic_id: string;
};

export class PgUserRepository implements UserRepository {
  constructor(private readonly databaseUrl: string) {}

  async findByEmail(email: string): Promise<UserRecord | null> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    await client.connect();
    try {
      const result = await client.query<UserRow>(
        `SELECT id, email, password_hash, role, clinic_id
         FROM users
         WHERE email = $1`,
        [email],
      );
      const row = result.rows[0];
      if (!row) {
        return null;
      }
      return {
        id: row.id,
        email: row.email,
        passwordHash: row.password_hash,
        role: row.role,
        clinicId: row.clinic_id,
      };
    } finally {
      await client.end().catch(() => undefined);
    }
  }
}
