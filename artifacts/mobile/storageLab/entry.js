/**
 * Exclusive JavaScript entry for AnyChess Storage Lab.
 *
 * This file must NEVER import expo-router/entry, app/_layout.tsx, or any
 * product bootstrap (migrations, cloud, personal backup recovery).
 * The 02C migration engine is loaded only from StorageLabScreen / lab runners.
 */
import 'react-native-gesture-handler';
import { registerRootComponent } from 'expo';
import { StorageLabRoot } from '../lib/storageLab/StorageLabRoot.tsx';

registerRootComponent(StorageLabRoot);
