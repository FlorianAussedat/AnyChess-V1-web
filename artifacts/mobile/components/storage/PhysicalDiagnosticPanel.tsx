import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { copyToClipboard } from '@/lib/clipboard';
import { fileTransferRuntime } from '@/lib/files/chessFileTransfer';
import {
  copyDiagnosticReport,
  physicalDiagnosticText,
} from '@/lib/storage/physicalDiagnosticText';
import { runSharedPhysicalDiagnostic } from '@/lib/storage/runSharedPhysicalDiagnostic';
import type { PhysicalDiagnosticReport } from '@/lib/storage/physicalDiagnostic';

type Props = {
  runLabel: string;
  copyLabel: string;
  copiedLabel: string;
  exportLabel: string;
  textColor: string;
  accentColor: string;
  mutedColor: string;
};

export function PhysicalDiagnosticPanel({
  runLabel,
  copyLabel,
  copiedLabel,
  exportLabel,
  textColor,
  accentColor,
  mutedColor,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<PhysicalDiagnosticReport | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportState, setExportState] = useState<'idle' | 'shared' | 'cancelled' | 'failed'>('idle');

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const next = await runSharedPhysicalDiagnostic({
        onPartial: (partial) => {
          setReport(partial);
          setText(physicalDiagnosticText(partial));
        },
      });
      setReport(next);
      setText(physicalDiagnosticText(next));
    } catch {
      setError('unavailable');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View testID="physical-diagnostic-panel" style={{ gap: 10 }}>
      <Pressable
        onPress={() => void run()}
        disabled={busy}
        testID="physical-diagnostic-run"
        accessibilityRole="button"
      >
        <Text style={{ color: accentColor }}>{runLabel}</Text>
      </Pressable>
      {busy ? <ActivityIndicator color={accentColor} /> : null}
      {error ? (
        <Text style={{ color: mutedColor }} testID="physical-diagnostic-error">
          {error}
        </Text>
      ) : null}
      {text ? (
        <View testID="physical-diagnostic-report" style={{ gap: 8 }}>
          <Text selectable style={{ color: textColor }}>
            {text}
          </Text>
          <Pressable
            testID="physical-diagnostic-copy"
            onPress={() => {
              void copyDiagnosticReport(text, copyToClipboard).then((result) => {
                setCopied(result.confirmed);
              });
            }}
          >
            <Text style={{ color: accentColor }}>
              {copied ? copiedLabel : copyLabel}
            </Text>
          </Pressable>
          <Pressable
            testID="physical-diagnostic-export"
            onPress={() => {
              void fileTransferRuntime()
                .shareText(text)
                .then((result) => {
                  setExportState(result === 'cancelled' ? 'cancelled' : 'shared');
                })
                .catch(() => {
                  setExportState('failed');
                });
            }}
          >
            <Text style={{ color: accentColor }}>{exportLabel}</Text>
          </Pressable>
          {exportState !== 'idle' ? (
            <Text style={{ color: mutedColor }} testID="physical-diagnostic-export-state">
              {exportState}
            </Text>
          ) : null}
          {report ? (
            <Text style={{ color: mutedColor }}>
              {report.status}:{report.hypotheses[0]?.confidence ?? 'low'}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
