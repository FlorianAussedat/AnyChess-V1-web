import { stageSignupProfile } from '../cloud/signupProfile.ts';
import { validAuthEmail } from '../cloud/authRequest.ts';
import { savePendingAvatar } from './avatarLocal.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';

export type CreateAccountResult = {
  ok: boolean;
  error?: string;
  retryAfterSeconds?: number;
  pendingUserId?: string;
  draftSaved?: boolean;
};

/**
 * Profile drafts are attached only to a server-confirmed new identity. The password is only forwarded to auth and never stored.
 */
export async function submitCreateAccount(input: {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
  avatarDataUrl: string | null;
  mascotId?: string | null;
  storage: KeyValueStorage;
  updateUsername: (username: string) => Promise<void>;
  signUp: (email: string, password: string, username?: string) => Promise<CreateAccountResult>;
  abandoned?: () => boolean;
}): Promise<CreateAccountResult> {
  const username = input.username.trim();
  if (!username) return { ok: false, error: 'username_required' };
  const email = input.email.trim();
  if (!validAuthEmail(email)) return { ok: false, error: 'email_invalid' };
  if (input.password.length < 6) return { ok: false, error: 'weak_password' };
  if (input.password !== input.confirmPassword) return { ok: false, error: 'password_mismatch' };
  if (input.abandoned?.()) return { ok: false, error: 'unexpected' };
  try {
    const result = await input.signUp(email, input.password, username);
    if (input.abandoned?.()) return { ok: false, error: 'unexpected' };
    if (!result.ok && (result.error !== 'confirm_email' || !result.pendingUserId)) return result;
    if (result.ok) await input.updateUsername(username);
    else {
      try {
        await stageSignupProfile(input.storage, {
          userId: result.pendingUserId!,
          email: email.toLowerCase(),
          username,
          avatarDataUrl: input.avatarDataUrl,
          mascotId: input.mascotId,
        });
      } catch {
        return { ok: false, error: 'local_save_failed', pendingUserId: result.pendingUserId, draftSaved: false };
      }
    }
    if (input.abandoned?.()) return { ok: false, error: 'unexpected' };
    if (input.mascotId) await savePendingAvatar(input.storage, email, '', 'mascot', input.mascotId);
    else if (input.avatarDataUrl?.startsWith('data:image/'))
      await savePendingAvatar(input.storage, email, input.avatarDataUrl);
    return { ...result, draftSaved: result.error === 'confirm_email' ? true : result.draftSaved };
  } catch {
    return { ok: false, error: 'local_save_failed' };
  }
}

/** Rewrite the signup draft after a durable write failed. Does not create another remote account. */
export async function retrySignupProfileDraft(input: {
  username: string;
  email: string;
  pendingUserId: string;
  avatarDataUrl: string | null;
  mascotId?: string | null;
  storage: KeyValueStorage;
}): Promise<CreateAccountResult> {
  try {
    await stageSignupProfile(input.storage, {
      userId: input.pendingUserId,
      email: input.email.trim().toLowerCase(),
      username: input.username.trim(),
      avatarDataUrl: input.avatarDataUrl,
      mascotId: input.mascotId,
    });
    if (input.mascotId) await savePendingAvatar(input.storage, input.email, '', 'mascot', input.mascotId);
    else if (input.avatarDataUrl?.startsWith('data:image/')) {
      await savePendingAvatar(input.storage, input.email, input.avatarDataUrl);
    }
    return { ok: false, error: 'confirm_email', pendingUserId: input.pendingUserId, draftSaved: true };
  } catch {
    return { ok: false, error: 'local_save_failed', pendingUserId: input.pendingUserId, draftSaved: false };
  }
}
