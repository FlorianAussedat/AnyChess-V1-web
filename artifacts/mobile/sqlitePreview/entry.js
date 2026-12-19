/**
 * Exclusive JavaScript entry for AnyChess SQLite Essai.
 *
 * This file must never import expo-router/entry, app/_layout.tsx, cloud,
 * AsyncStorage adapters, historical migrations, or Storage Lab / Rehearsal.
 */
import 'react-native-gesture-handler';
import { registerRootComponent } from 'expo';
import { SqlitePreviewRoot } from '../lib/sqlitePreview/SqlitePreviewRoot.tsx';

registerRootComponent(SqlitePreviewRoot);
