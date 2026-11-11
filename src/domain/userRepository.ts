// Requests travel interface -> domain -> data. This folder does not import Express or write SQL.

export type UserRecord = {
  id: string;
  email: string;
  passwordHash: string;
  role: string;
  clinicId: string;
};

export interface UserRepository {
  findByEmail(email: string): Promise<UserRecord | null>;
}
