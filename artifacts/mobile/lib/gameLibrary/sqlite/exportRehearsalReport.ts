/**
 * Write + share a consolidated anonymized rehearsal report (Pixel recette).
 * Minimal surface — reuses expo-file-system + expo-sharing like Storage Lab.
 */
import type { AnonymizedRehearsalReport } from './physicalRehearsal.ts';

export type RehearsalReportExportResult = {
  ok: boolean;
  uri: string | null;
  bytes: number;
  shareMethod: 'expo-sharing' | 'clipboard-fallback' | 'unavailable';
  detail: string;
};

export async function exportAndShareRehearsalReport(
  report: AnonymizedRehearsalReport,
  options?: { copyFallback?: (text: string) => Promise<void> },
): Promise<RehearsalReportExportResult> {
  const body = JSON.stringify(report, null, 2);
  const bytes = new TextEncoder().encode(body).length;
  try {
    const FileSystem = await import('expo-file-system/legacy');
    const base = FileSystem.cacheDirectory ?? FileSystem.documentDirectory ?? null;
    if (!base) {
      if (options?.copyFallback) {
        await options.copyFallback(body);
        return {
          ok: true,
          uri: null,
          bytes,
          shareMethod: 'clipboard-fallback',
          detail: 'no fs directory; copied JSON',
        };
      }
      return {
        ok: false,
        uri: null,
        bytes,
        shareMethod: 'unavailable',
        detail: 'expo-file-system directory unavailable',
      };
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `anychess-rehearsal-report-${stamp}.json`;
    const uri = `${base}${fileName}`;
    await FileSystem.writeAsStringAsync(uri, body, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    try {
      const Sharing = await import('expo-sharing');
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, {
          mimeType: 'application/json',
          dialogTitle: 'AnyChess Storage Rehearsal — rapport',
          UTI: 'public.json',
        });
        return {
          ok: true,
          uri,
          bytes,
          shareMethod: 'expo-sharing',
          detail: `shared ${fileName}`,
        };
      }
    } catch {
      /* fall through to clipboard */
    }
    if (options?.copyFallback) {
      await options.copyFallback(body);
      return {
        ok: true,
        uri,
        bytes,
        shareMethod: 'clipboard-fallback',
        detail: `wrote ${fileName}; share unavailable — copied`,
      };
    }
    return {
      ok: true,
      uri,
      bytes,
      shareMethod: 'unavailable',
      detail: `wrote ${fileName}; share unavailable`,
    };
  } catch (error) {
    if (options?.copyFallback) {
      await options.copyFallback(body);
      return {
        ok: true,
        uri: null,
        bytes,
        shareMethod: 'clipboard-fallback',
        detail: `export failed; copied: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }
    return {
      ok: false,
      uri: null,
      bytes,
      shareMethod: 'unavailable',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}
