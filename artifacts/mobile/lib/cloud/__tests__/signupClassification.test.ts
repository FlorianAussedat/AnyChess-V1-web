import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifySignupResponse } from '../authErrors.ts';

describe('signup responses', () => {
  it('does not treat a hidden existing account as a sent email', () => {
    const hidden = classifySignupResponse(200, {
      id: 'user-1',
      email: 'ada@example.com',
      identities: [],
      confirmation_sent_at: '2026-10-01T00:00:00.000Z',
    });
    assert.equal(hidden.kind, 'ambiguous');
  });

  it('recognises a new address that actually asked for confirmation', () => {
    const created = classifySignupResponse(200, {
      id: 'user-2',
      email: 'new@example.com',
      identities: [{ id: 'user-2' }],
      confirmation_sent_at: '2026-10-01T00:00:00.000Z',
    });
    assert.equal(created.kind, 'confirmation');
  });

  it('recognises an unconfirmed account when identities are present', () => {
    const pending = classifySignupResponse(200, {
      id: 'user-3',
      identities: [{ id: 'user-3' }],
    });
    assert.equal(pending.kind, 'confirmation');
  });

  it('uses an explicit taken error and a rate-limit delay', () => {
    assert.equal(
      classifySignupResponse(422, { error_code: 'user_already_exists', msg: 'already registered' }).kind,
      'taken',
    );
    const limited = classifySignupResponse(429, { msg: 'For security purposes, you can only request this after 47 seconds.' });
    assert.equal(limited.kind, 'error');
    if (limited.kind === 'error') {
      assert.equal(limited.error, 'rate_limited');
      assert.equal(limited.retryAfterSeconds, 47);
    }
  });

  it('offers sign-in or an explicit password reset when the address may already be used', () => {
    const screen = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../app/creer-compte.tsx'), 'utf8');
    assert.match(screen, /notice === 'sent' \? null/);
    assert.match(screen, /create-account-recover/);
    assert.match(screen, /cloud\.recover/);
    assert.match(screen, /create-account-back-signin/);
    assert.doesNotMatch(screen, /create-account-go-signin/);
    assert.doesNotMatch(screen, /void recover\(\);\s*\n\s*void submit/);
    const submit = screen.slice(screen.indexOf('const submit'), screen.indexOf('const recover'));
    assert.equal(submit.includes('recoverPassword('), false);
  });

  it('keeps confirmation resend on a pending signup and never starts recovery from the submit path', () => {
    const screen = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../app/creer-compte.tsx'), 'utf8');
    assert.match(screen, /notice === 'sent' \? \(/);
    assert.match(screen, /create-account-resend/);
    const submit = screen.slice(screen.indexOf('const submit'), screen.indexOf('const recover'));
    assert.doesNotMatch(submit, /recoverPassword|recover\(/);
  });

  it('treats a dropped request as offline', () => {
    const dropped = classifySignupResponse(0, null);
    assert.equal(dropped.kind, 'error');
    if (dropped.kind === 'error') assert.equal(dropped.error, 'offline');
  });
});
