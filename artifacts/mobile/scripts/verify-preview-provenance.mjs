#!/usr/bin/env node
/**
 * Preview APK provenance gate. Never prints secrets.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { normalizeFileSha256, normalizeSha, DEFAULTS } from './verify-preview-apk.mjs';

const require = createRequire(import.meta.url);
const EXPECTED_CERT = require('../signing/next-preview-release-cert.json').certSha256;

export const PROVENANCE_SCHEMA_VERSION = 1;

export function buildProvenance(fields) {
  const provenance = {
    schemaVersion: PROVENANCE_SCHEMA_VERSION,
    packageName: fields.packageName || DEFAULTS.packageName,
    versionName: fields.versionName || DEFAULTS.versionName,
    versionCode: Number(fields.versionCode),
    appSha: String(fields.appSha || '').trim().toLowerCase(),
    workflowSha: String(fields.workflowSha || '').trim().toLowerCase(),
    apkSha256: normalizeFileSha256(fields.apkSha256 || ''),
    certSha256: normalizeSha(fields.certSha256 || EXPECTED_CERT),
    githubRunId: String(fields.githubRunId || ''),
    githubRepository: String(fields.githubRepository || ''),
    workflowFile: String(fields.workflowFile || '.github/workflows/preview-apk.yml'),
  };
  validateProvenanceShape(provenance);
  return provenance;
}

export function validateProvenanceShape(p) {
  const errors = [];
  if (p.schemaVersion !== PROVENANCE_SCHEMA_VERSION) {
    errors.push(`schemaVersion ${p.schemaVersion} != ${PROVENANCE_SCHEMA_VERSION}`);
  }
  if (p.packageName !== DEFAULTS.packageName) errors.push('packageName mismatch');
  if (p.versionName !== DEFAULTS.versionName) errors.push('versionName mismatch');
  if (!Number.isInteger(p.versionCode) || p.versionCode < 1) errors.push('invalid versionCode');
  if (!/^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(p.appSha)) errors.push('invalid appSha');
  if (!/^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(p.workflowSha)) errors.push('invalid workflowSha');
  if (!/^[0-9a-f]{64}$/.test(p.apkSha256)) errors.push('invalid apkSha256');
  if (normalizeSha(p.certSha256) !== normalizeSha(EXPECTED_CERT)) {
    errors.push('certSha256 does not match the dedicated Preview 0.1.0 certificate');
  }
  if (!/^[0-9]+$/.test(p.githubRunId)) errors.push('invalid githubRunId');
  if (!p.githubRepository.includes('/')) errors.push('invalid githubRepository');
  if (!p.workflowFile.endsWith('preview-apk.yml')) errors.push('unexpected workflowFile');
  if (errors.length) {
    const err = new Error(`Invalid provenance: ${errors.join('; ')}`);
    err.errors = errors;
    throw err;
  }
  return true;
}

export function assertProvenanceMatchesApk(provenance, apkFacts) {
  const errors = [];
  if (Number(provenance.versionCode) !== Number(apkFacts.versionCode)) {
    errors.push('versionCode provenance != APK');
  }
  if (normalizeFileSha256(provenance.apkSha256) !== normalizeFileSha256(apkFacts.fileSha256)) {
    errors.push('apkSha256 provenance != APK bytes');
  }
  if (normalizeSha(provenance.certSha256) !== normalizeSha(apkFacts.certSha256)) {
    errors.push('certSha256 provenance != APK signer');
  }
  if (provenance.packageName !== apkFacts.packageName) {
    errors.push('packageName provenance != APK');
  }
  if (errors.length) {
    const err = new Error(`Provenance/APK mismatch: ${errors.join('; ')}`);
    err.errors = errors;
    throw err;
  }
  return true;
}

export function readProvenanceFile(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  validateProvenanceShape(raw);
  return raw;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const file = process.argv[2];
    if (!file) throw new Error('usage: node scripts/verify-preview-provenance.mjs <provenance.json>');
    const p = readProvenanceFile(file);
    console.log('[anychess preview] provenance OK');
    console.log(
      JSON.stringify(
        {
          schemaVersion: p.schemaVersion,
          versionCode: p.versionCode,
          appSha: p.appSha,
          workflowSha: p.workflowSha,
          apkSha256: p.apkSha256,
          certSha256: p.certSha256,
          githubRunId: p.githubRunId,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
