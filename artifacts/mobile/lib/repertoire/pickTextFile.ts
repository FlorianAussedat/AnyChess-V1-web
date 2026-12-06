/** Pick a plain-text file for folder-sheet import (never writes into PGNs). */
import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { readPgnAsset } from '../files/readPgnFile.ts';

export type PickedTextFile = {
  name: string;
  text: string;
};

export async function pickTextFile(): Promise<PickedTextFile | null> {
  let picked: { name: string; text: string; error?: string } | null;
  if (Platform.OS === 'web') {
    picked = await new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.txt,.md,text/plain,*/*';
      input.multiple = false;
      let reading = false;
      let settled = false;
      const finish = (file: { name: string; text: string; error?: string } | null) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('focus', focus);
        input.remove();
        resolve(file);
      };
      const focus = () =>
        setTimeout(() => {
          if (!reading && !input.files?.length) finish(null);
        }, 500);
      input.oncancel = () => finish(null);
      input.onchange = () => {
        reading = true;
        const file = input.files?.[0];
        if (!file) finish(null);
        else
          void file.text().then((text) => finish({ name: file.name, text }), (err) =>
            finish({ name: file.name, text: '', error: String(err) }),
          );
      };
      window.addEventListener('focus', focus);
      input.click();
    });
  } else {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['text/plain', 'text/*', '*/*'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.[0]) return null;
    const asset = await readPgnAsset(result.assets[0]);
    picked = {
      name: asset.filename,
      text: asset.text,
      error: asset.error,
    };
  }
  if (!picked || picked.error) {
    if (picked?.error) throw new Error(picked.error);
    return null;
  }
  return { name: picked.name, text: picked.text };
}
