import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PasswordField } from '@/components/cloud/PasswordField';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import {
  createNativeSqlitePreviewAccount,
  readNativeSignedInEmail,
  signInNativeSqlitePreviewAccount,
  signOutNativeSqlitePreviewAccount,
} from '@/lib/sqlitePreview/nativeAccountSession';
import { admittedGuestSpace } from '@/lib/sqlitePreview/guestAccess';

export function SqlitePreviewAccountScreen({ mode }: { mode: 'account' | 'create' }) {
  const colors = useColors();
  const insets = useAppSafeInsets();
  const router = useRouter();
  const { language } = useTranslation();
  const fr = language === 'fr';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [adoptGuest, setAdoptGuest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owner = admittedGuestSpace()?.owner ?? 'guest';
  const signedIn = owner !== 'guest';
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null);

  React.useEffect(() => {
    if (!signedIn) {
      setSignedInEmail(null);
      return;
    }
    let cancelled = false;
    readNativeSignedInEmail()
      .then((email) => {
        if (!cancelled) setSignedInEmail(email);
      })
      .catch(() => {
        if (!cancelled) setSignedInEmail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [signedIn, owner]);

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
      setPassword('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'sqlitepreview_account_failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[styles.page, { paddingTop: insets.contentTop, paddingBottom: insets.contentBottom + 24 }]}
      testID="sqlite-preview-account-screen"
    >
      <ScreenHeader title={fr ? 'Compte' : 'Account'} subtitle={fr ? 'Espace local isolé' : 'Isolated local space'} />
      <Text style={{ color: colors.mutedForeground }}>
        {signedIn
          ? fr
            ? `Compte local connecté${signedInEmail ? ` : ${signedInEmail}` : ''}. La synchronisation reste fermée.`
            : `Local account signed in${signedInEmail ? `: ${signedInEmail}` : ''}. Sync stays closed.`
          : fr
            ? 'Espace invité. Les comptes locaux restent sur cet appareil.'
            : 'Guest space. Local accounts stay on this device.'}
      </Text>

      {!signedIn ? (
        <View style={styles.form}>
          <TextInput
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            placeholder={fr ? 'E-mail fictif' : 'Fictional email'}
            placeholderTextColor={colors.mutedForeground}
            style={[styles.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
            testID="sqlite-preview-account-email"
          />
          <PasswordField
            value={password}
            onChangeText={setPassword}
            placeholder={fr ? 'Mot de passe' : 'Password'}
            testID="sqlite-preview-account-password"
            purpose={mode === 'create' ? 'new' : 'current'}
          />
          {mode === 'create' ? (
            <Pressable onPress={() => setAdoptGuest((value) => !value)} testID="sqlite-preview-account-adopt">
              <Text style={{ color: colors.foreground }}>
                {adoptGuest
                  ? fr
                    ? 'Les données invitées seront copiées dans ce compte.'
                    : 'Guest data will be copied into this account.'
                  : fr
                    ? 'Ne pas reprendre les données invitées.'
                    : 'Do not adopt guest data.'}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            disabled={busy}
            onPress={() =>
              void run(async () => {
                if (mode === 'create') {
                  await createNativeSqlitePreviewAccount({ email, password, adoptGuest });
                } else {
                  await signInNativeSqlitePreviewAccount(email, password);
                }
              })
            }
            style={[styles.primary, { backgroundColor: colors.primary, opacity: busy ? 0.5 : 1 }]}
            testID={mode === 'create' ? 'sqlite-preview-account-create' : 'sqlite-preview-account-signin'}
          >
            <Text style={{ color: colors.primaryForeground, textAlign: 'center', fontFamily: DesignTokens.typography.weightSemiBold }}>
              {mode === 'create' ? (fr ? 'Créer le compte' : 'Create account') : fr ? 'Se connecter' : 'Sign in'}
            </Text>
          </Pressable>
          {mode === 'account' ? (
            <Pressable onPress={() => router.push('/creer-compte')} testID="sqlite-preview-account-open-create">
              <Text style={{ color: colors.primary, textAlign: 'center' }}>{fr ? 'Créer un compte' : 'Create an account'}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <Pressable
          disabled={busy}
          onPress={() => void run(() => signOutNativeSqlitePreviewAccount().then(() => undefined))}
          style={[styles.primary, { backgroundColor: colors.primary, opacity: busy ? 0.5 : 1 }]}
          testID="sqlite-preview-account-signout"
        >
          <Text style={{ color: colors.primaryForeground, textAlign: 'center' }}>{fr ? 'Se déconnecter' : 'Sign out'}</Text>
        </Pressable>
      )}

      {error ? (
        <Text style={{ color: colors.destructive }} testID="sqlite-preview-account-error">
          {error}
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: DesignTokens.spacing.screenX, gap: 12 },
  form: { gap: 12 },
  input: { borderWidth: 1, borderRadius: DesignTokens.radius.md, paddingHorizontal: 12, minHeight: 48 },
  primary: { borderRadius: DesignTokens.radius.md, paddingVertical: 14, minHeight: DesignTokens.minTouchTarget, justifyContent: 'center' },
});
