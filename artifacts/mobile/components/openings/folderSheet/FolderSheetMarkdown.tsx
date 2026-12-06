/**
 * Minimal markdown-lite renderer for pedagogical sheet blocks.
 * Supports paragraphs, `- ` / `* ` lists, `#`/`##` headings, and **bold**.
 */
import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';

type Props = {
  text: string;
  testID?: string;
};

function renderInline(text: string, color: string, keyPrefix: string) {
  const parts: React.ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let i = 0;
  while ((match = re.exec(text))) {
    if (match.index > last) {
      parts.push(
        <Text key={`${keyPrefix}-t${i}`} style={{ color }}>
          {text.slice(last, match.index)}
        </Text>,
      );
    }
    parts.push(
      <Text
        key={`${keyPrefix}-b${i}`}
        style={{ color, fontFamily: DesignTokens.typography.weightSemiBold }}
      >
        {match[1]}
      </Text>,
    );
    last = match.index + match[0].length;
    i += 1;
  }
  if (last < text.length) {
    parts.push(
      <Text key={`${keyPrefix}-t${i}`} style={{ color }}>
        {text.slice(last)}
      </Text>,
    );
  }
  return parts.length ? parts : (
    <Text style={{ color }}>{text}</Text>
  );
}

export function FolderSheetMarkdown({ text, testID }: Props) {
  const colors = useColors();
  const blocks = useMemo(() => {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const out: { kind: 'h1' | 'h2' | 'li' | 'p'; text: string }[] = [];
    let para: string[] = [];
    const flush = () => {
      if (!para.length) return;
      out.push({ kind: 'p', text: para.join(' ').trim() });
      para = [];
    };
    for (const raw of lines) {
      const line = raw.trimEnd();
      if (!line.trim()) {
        flush();
        continue;
      }
      if (line.startsWith('## ')) {
        flush();
        out.push({ kind: 'h2', text: line.slice(3).trim() });
        continue;
      }
      if (line.startsWith('# ')) {
        flush();
        out.push({ kind: 'h1', text: line.slice(2).trim() });
        continue;
      }
      if (/^[-*]\s+/.test(line.trim())) {
        flush();
        out.push({ kind: 'li', text: line.trim().replace(/^[-*]\s+/, '') });
        continue;
      }
      para.push(line.trim());
    }
    flush();
    return out;
  }, [text]);

  if (!text.trim()) return null;

  return (
    <View style={styles.root} testID={testID}>
      {blocks.map((block, index) => {
        if (block.kind === 'h1') {
          return (
            <Text
              key={`h1-${index}`}
              style={[styles.h1, { color: colors.foreground }]}
            >
              {renderInline(block.text, colors.foreground, `h1-${index}`)}
            </Text>
          );
        }
        if (block.kind === 'h2') {
          return (
            <Text
              key={`h2-${index}`}
              style={[styles.h2, { color: colors.foreground }]}
            >
              {renderInline(block.text, colors.foreground, `h2-${index}`)}
            </Text>
          );
        }
        if (block.kind === 'li') {
          return (
            <View key={`li-${index}`} style={styles.liRow}>
              <Text style={[styles.bullet, { color: colors.mutedForeground }]}>•</Text>
              <Text style={[styles.body, { color: colors.foreground, flex: 1 }]}>
                {renderInline(block.text, colors.foreground, `li-${index}`)}
              </Text>
            </View>
          );
        }
        return (
          <Text key={`p-${index}`} style={[styles.body, { color: colors.foreground }]}>
            {renderInline(block.text, colors.foreground, `p-${index}`)}
          </Text>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8 },
  h1: {
    fontSize: 18,
    lineHeight: 24,
    fontFamily: DesignTokens.typography.weightBold,
  },
  h2: {
    fontSize: 16,
    lineHeight: 22,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    fontFamily: DesignTokens.typography.weightRegular,
  },
  liRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  bullet: {
    fontSize: 14,
    lineHeight: 20,
    fontFamily: DesignTokens.typography.weightRegular,
  },
});
