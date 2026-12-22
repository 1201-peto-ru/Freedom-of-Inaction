export type Visibility = 'public' | 'friends' | 'self';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string | null;
  email_verified_at: Date | null;
  handle: string;
  display_name: string;
  bio: string;
  skills: string[];
  avatar: Record<string, unknown>;
  profile_visibility: Visibility;
  presence_visibility: Visibility;
  status: 'active' | 'suspended' | 'deleted';
  last_login_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface SessionRow {
  id: string;
  user_id: string;
  expires_at: Date;
  revoked_at: Date | null;
}

export function toSelf(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    handle: u.handle,
    displayName: u.display_name,
    bio: u.bio,
    skills: u.skills,
    avatar: u.avatar,
    profileVisibility: u.profile_visibility,
    presenceVisibility: u.presence_visibility,
    createdAt: u.created_at,
    lastLoginAt: u.last_login_at,
  };
}

export function toPublicProfile(u: UserRow) {
  return {
    id: u.id,
    handle: u.handle,
    displayName: u.display_name,
    bio: u.bio,
    skills: u.skills,
    avatar: u.avatar,
    createdAt: u.created_at,
  };
}

export function toSummary(u: Pick<UserRow, 'id' | 'handle' | 'display_name' | 'avatar'>) {
  return { id: u.id, handle: u.handle, displayName: u.display_name, avatar: u.avatar };
}
