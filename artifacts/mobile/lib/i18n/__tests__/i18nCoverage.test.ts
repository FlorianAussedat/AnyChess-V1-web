/**
 * Phase 2 i18n / settings / notation independence checks.
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { PreferencesStore } from '../../preferences/PreferencesStore.ts';
import { translate } from '../messages.ts';
import { backupCountLabel } from '../backupCountLabel.ts';
import { tMsg } from '../tMsg.ts';
import { formatSanForDisplay } from '../../chess/notation.ts';
import { preferencesStore } from '../../preferences/PreferencesStore.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

describe('i18n dictionaries', () => {
  it('explains the confirmed DeepL monthly quota without inventing a resume time', () => {
    assert.match(translate('fr', 'pgn.translationQuota'), /500 000/);
    assert.match(translate('fr', 'pgn.translationQuota'), /DeepL/);
    assert.match(translate('fr', 'pgn.translationQuota'), /déjà traduits/);
    assert.match(translate('fr', 'pgn.serviceNotConfigured'), /clé serveur|DeepL/);
    assert.match(translate('fr', 'pgn.translationQuotaResume', { delay: '13 h 31 min 45 s' }), /13 h 31 min 45 s/);
    assert.match(translate('fr', 'pgn.translationUsage', { used: 1200, limit: 500000 }), /1200/);
    assert.doesNotMatch(translate('fr', 'pgn.translationQuota'), /heure|demain|24/);
  });

  it('Quelle ouverture level hints stay FR/EN and mention the real 10-question test', () => {
    assert.match(translate('fr', 'quiz.quelleIntro', { count: 10 }), /10 questions/);
    assert.match(translate('en', 'quiz.quelleIntro', { count: 10 }), /10-question/);
    assert.match(translate('fr', 'quiz.quelleLevel.confirme'), /variantes/);
    assert.match(translate('en', 'quiz.quelleLevel.confirme'), /variations/);
    assert.match(translate('fr', 'quiz.quelleLevel.grandMaitre'), /sans propositions/);
  });

  it('exposes culture quiz recap copy in FR and EN', () => {
    assert.equal(translate('fr', 'quiz.yourAnswers'), 'Tes réponses');
    assert.equal(translate('en', 'quiz.yourAnswers'), 'Your answers');
    assert.match(translate('fr', 'quiz.correctAnswersCount', { count: 3 }), /Bonnes réponses : 3/);
    assert.match(translate('fr', 'quiz.incorrectAnswersCount', { count: 2 }), /Mauvaises réponses : 2/);
    assert.match(translate('fr', 'quiz.yourChoice', { answer: 'e4' }), /Ta réponse : e4/);
    assert.match(translate('fr', 'quiz.seeExplanation'), /explication/);
  });

  it('Profile preference labels differ FR vs EN', () => {
    assert.equal(translate('fr', 'profil.language'), "Langue de l'application");
    assert.equal(translate('en', 'profil.language'), 'App language');
    assert.equal(translate('fr', 'profil.notation'), 'Notation des échecs');
    assert.equal(translate('en', 'profil.notation'), 'Chess notation');
    assert.equal(translate('fr', 'profil.notationFr'), 'Française');
    assert.equal(translate('en', 'profil.notationFr'), 'French');
    assert.equal(translate('fr', 'profil.notationEn'), 'Anglaise / Internationale');
    assert.equal(translate('en', 'profil.notationEn'), 'English / International');
  });

  it('exposes account sync copy in FR and EN', () => {
    assert.equal(translate('fr', 'cloud.signIn'), 'Se connecter');
    assert.equal(translate('fr', 'cloud.signUp'), 'Créer un compte');
    assert.equal(
      translate('fr', 'guest.userPrompt'),
      'Connecte-toi pour gérer ton profil, personnaliser l’application et retrouver tes données sur tes appareils.',
    );
    assert.equal(
      translate('fr', 'guest.settingsNotice'),
      'Tes réglages sont enregistrés sur cet appareil. Connecte-toi pour les retrouver sur tes autres appareils.',
    );
    assert.equal(translate('fr', 'profil.langFr'), 'Français');
    assert.equal(translate('fr', 'profil.langEn'), 'English');
    assert.equal(translate('en', 'profil.langFr'), 'Français');
    assert.equal(translate('en', 'profil.langEn'), 'English');
    assert.equal(translate('en', 'cloud.signUp'), 'Create account');
    assert.match(translate('fr', 'profil.saveBodyLocal'), /désactivée/);
    assert.match(translate('en', 'profil.saveBodyLocal'), /disabled/);
    assert.doesNotMatch(translate('fr', 'profil.saveBodyLocal'), /synchronisent/);
    assert.match(translate('fr', 'cloud.signupAmbiguous'), /mot de passe/);
    assert.match(translate('fr', 'cloud.signupAmbiguous'), /Aucun compte supplémentaire/);
    assert.doesNotMatch(translate('fr', 'cloud.signupAmbiguous'), /oublié/i);
    assert.equal(translate('fr', 'cloud.statusSynced'), 'Synchronisé');
    assert.equal(translate('fr', 'cloud.statusPending'), 'En attente');
    assert.equal(translate('fr', 'cloud.statusSyncing'), 'Synchronisation en cours');
    assert.equal(translate('fr', 'cloud.statusError'), 'Erreur');
    assert.equal(
      translate('fr', 'cloud.confirmSent'),
      'La demande de confirmation a été enregistrée. Si un e-mail arrive, ouvre-le pour activer le compte, puis reviens te connecter. Sinon, vérifie les indésirables ou renvoie l’e-mail.',
    );
    assert.equal(translate('fr', 'cloud.resendEmail'), 'Renvoyer l’e-mail');
    assert.equal(translate('fr', 'cloud.backToSignIn'), 'Revenir à la connexion');
    assert.match(translate('fr', 'cloud.errorEmailNotConfirmed'), /pas encore confirmée/);
    assert.equal(
      translate('fr', 'cloud.pendingConfirmationEmail', { email: 'ada@example.com' }),
      'Adresse concernée : ada@example.com',
    );
    assert.equal(translate('fr', 'account.passwordMismatch'), 'Les deux mots de passe ne correspondent pas.');
    assert.equal(translate('en', 'account.confirmPassword'), 'Confirm password');
    assert.equal(translate('fr', 'cloud.profileLoading'), 'Chargement du profil…');
    assert.equal(translate('fr', 'cloud.localSaveSaving'), 'Enregistrement local en cours');
    assert.equal(translate('fr', 'cloud.localSaveSaved'), 'Enregistrement local réussi');
    assert.equal(translate('fr', 'cloud.localSaveFailedStatus'), 'Enregistrement local échoué');
    assert.equal(translate('fr', 'cloud.remoteSyncDisabled'), 'Synchronisation distante désactivée');
    assert.match(translate('fr', 'cloud.errorInvalid'), /incorrect/);
    assert.match(translate('fr', 'cloud.errorOffline'), /réseau/);
    assert.match(translate('fr', 'cloud.errorRateLimit'), /Trop de tentatives/);
    assert.doesNotMatch(translate('fr', 'cloud.errorUnexpected'), /refusée/);
    assert.equal(
      translate('fr', 'cloud.statusUnconfigured'),
      'Connexion au compte temporairement indisponible.',
    );
    assert.equal(
      translate('en', 'cloud.statusUnconfigured'),
      'Account sign-in is temporarily unavailable.',
    );
    assert.doesNotMatch(translate('fr', 'cloud.unconfiguredHint'), /EXPO_PUBLIC_SUPABASE|DEEPL/);
    assert.doesNotMatch(translate('en', 'cloud.unconfiguredHint'), /EXPO_PUBLIC_SUPABASE|DEEPL/);
  });

  it('reset confirmation copy clarifies scope', () => {
    assert.match(translate('fr', 'profil.resetPrefsBody'), /profil/i);
    assert.match(translate('en', 'profil.resetPrefsBody'), /profile/i);
    assert.match(translate('fr', 'profil.resetRecordsBody'), /records/);
    assert.match(translate('en', 'profil.resetRecordsBody'), /records/);
    assert.match(translate('fr', 'profil.resetRecordsBody'), /conservés/);
    assert.match(translate('en', 'profil.resetRecordsBody'), /kept/);
  });

  it('exposes activity resume and discard copy in FR and EN', () => {
    assert.equal(translate('fr', 'activity.resumeTitle'), 'Activités en cours');
    assert.equal(translate('fr', 'activity.resumeCta'), 'Reprendre');
    assert.equal(
      translate('fr', 'activity.discardPartieBody'),
      'Vous allez perdre votre partie en cours. Voulez-vous vraiment quitter ?',
    );
    assert.equal(translate('fr', 'activity.discardPartieConfirm'), 'Quitter la partie');
    assert.equal(translate('fr', 'activity.discardProblemeConfirm'), 'Quitter le problème');
    assert.equal(translate('fr', 'activity.discardQuizConfirm'), 'Quitter le quiz');
    assert.equal(translate('fr', 'activity.discardCoursConfirm'), 'Quitter le cours');
    assert.equal(translate('fr', 'activity.discardExerciceConfirm'), 'Quitter l’exercice');
    assert.equal(translate('fr', 'activity.backPartieTitle'), 'Quitter la partie ?');
    assert.equal(translate('fr', 'activity.backExerciceTitle'), 'Abandonner l’exercice ?');
    assert.equal(translate('fr', 'activity.backExerciceConfirm'), 'Abandonner');
    assert.equal(translate('fr', 'activity.quitCta'), 'Quitter');
    assert.equal(translate('fr', 'common.cancel'), 'Annuler');
    assert.equal(translate('en', 'activity.resumeTitle'), 'Activities in progress');
    assert.match(translate('en', 'activity.discardPartieBody'), /lose your current game/i);
  });

  it('interpolates params', () => {
    assert.equal(
      translate('en', 'puzzle.nextMove', { san: 'Nf3' }),
      'Next move: Nf3',
    );
    assert.equal(
      translate('fr', 'blind.recognized', { san: 'Cf3' }),
      'Reconnu : Cf3',
    );
  });

  it('replaces backup placeholders that Pixel showed as {count}/{size}/{when}/{filename}', () => {
    assert.equal(
      translate('fr', 'backup.lastBackup', { when: '16 déc. 2026, 15:10' }),
      'Dernière sauvegarde : 16 déc. 2026, 15:10',
    );
    assert.equal(
      translate('fr', 'backup.fileSize', { size: '77,5 Ko' }),
      'Taille du fichier : 77,5 Ko',
    );
    assert.equal(
      translate('fr', 'backup.createSuccess', {
        filename: 'AnyChess-sauvegarde-20261216-151053.anychess',
      }),
      'Sauvegarde créée : AnyChess-sauvegarde-20261216-151053.anychess',
    );
    assert.equal(translate('fr', 'backup.folderCount', { count: 4 }), '4 dossiers');
    assert.equal(translate('fr', 'backup.gameCount', { count: 12 }), '12 parties');
    assert.equal(backupCountLabel('fr', 'game', 0), '0 partie');
    assert.equal(backupCountLabel('fr', 'game', 1), '1 partie');
    assert.equal(backupCountLabel('fr', 'game', 2), '2 parties');
    assert.equal(backupCountLabel('fr', 'libraryFolder', 1), '1 dossier de parties');
    assert.equal(backupCountLabel('fr', 'repertoireFolder', 1), '1 dossier d’ouverture');
    assert.equal(backupCountLabel('fr', 'line', 1), '1 ligne');
    assert.equal(backupCountLabel('en', 'game', 0), '0 games');
    assert.equal(backupCountLabel('en', 'game', 1), '1 game');
    assert.doesNotMatch(
      translate('fr', 'backup.lastBackup', { when: 'now' }),
      /\{when\}/,
    );
    assert.doesNotMatch(
      translate('en', 'backup.fileSize', { size: '77.5 KB' }),
      /\{size\}/,
    );
    assert.equal(
      translate('fr', 'backup.savedToFolder', {
        filename: 'AnyChess-sauvegarde-20261216-151053.anychess',
      }),
      'Fichier enregistré et relu dans le dossier choisi : AnyChess-sauvegarde-20261216-151053.anychess.',
    );
  });
});

describe('notation display and unified preference', () => {
  it('formatter ignores app language — only chessNotation matters', () => {
    // FR UI + EN notation
    assert.equal(formatSanForDisplay('Nf3', 'en'), 'Nf3');
    // EN UI + FR notation
    assert.equal(formatSanForDisplay('Nf3', 'fr'), 'Cf3');
  });

  it('language=en aligns notation despite a legacy divergent patch', async () => {
    const store = new PreferencesStore(new MemoryKeyValueStorage());
    await store.ensureLoaded();
    await store.update({ language: 'en', chessNotation: 'fr' });
    const p = store.getPreferences();
    assert.equal(p.language, 'en');
    assert.equal(p.chessNotation, 'en');
    assert.equal(translate(p.language, 'game.yourTurn'), 'Your move.');
    assert.equal(formatSanForDisplay('Qxd8+', p.chessNotation), 'Qxd8+');
  });
});

describe('tMsg follows PreferencesStore language', () => {
  beforeEach(async () => {
    await preferencesStore.ensureLoaded();
    await preferencesStore.update({ language: 'fr' });
  });

  it('returns French then English after update', async () => {
    assert.equal(tMsg('game.yourTurn'), 'À toi de jouer.');
    await preferencesStore.update({ language: 'en' });
    assert.equal(tMsg('game.yourTurn'), 'Your move.');
    await preferencesStore.update({ language: 'fr' });
  });
});

describe('SpeechService rate ownership', () => {
  it('default rate is fixed TTS; speakAndWait settles on real end', () => {
    const speech = read('services/SpeechService.ts');
    assert.match(speech, /resolveRate/);
    assert.match(speech, /DEFAULT_TTS_RATE/);
    assert.match(speech, /speakAndWait/);
    assert.doesNotMatch(speech, /this\.currentRate\s*=/);
    assert.doesNotMatch(
      speech,
      /voiceSpeedToRate\(preferencesStore\.getPreferences\(\)\.voiceSpeed\)/,
    );
  });
});

describe('language preference persistence', () => {
  it('survives store reload', async () => {
    const kv = new MemoryKeyValueStorage();
    const a = new PreferencesStore(kv);
    await a.ensureLoaded();
    await a.update({ language: 'en', chessNotation: 'fr' });

    const b = new PreferencesStore(kv);
    await b.ensureLoaded();
    assert.equal(b.getPreferences().language, 'en');
    assert.equal(b.getPreferences().chessNotation, 'en');
  });
});
