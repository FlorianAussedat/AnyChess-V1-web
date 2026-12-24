#!/usr/bin/env node
/**
 * Read-only Expo project correspondence check.
 * Does not create, rename, or update any remote project.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { PREVIEW, DEV } = require('../lib/app/androidIdentity.cjs');
const { resolveAndroidVariant } = require('../lib/app/androidVariants.cjs');

const EXPECTED_OWNER = 'anychess';
const EXPECTED_PROJECT_ID = 'f42b44f4-73ce-4752-82d9-38d12f094d55';

async function graphql(token, query, variables) {
  const response = await fetch('https://api.expo.dev/graphql', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'user-agent': 'anychess-preview-expo-check',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) {
    throw new Error(`Expo GraphQL HTTP ${response.status}`);
  }
  return response.json();
}

export async function checkPreviewExpoProject({ env = process.env } = {}) {
  const token = String(env.EXPO_TOKEN || '').trim();
  if (!token) throw new Error('EXPO_TOKEN is required for the read-only Expo project check');
  const preview = resolveAndroidVariant('preview', env).expo;
  const dev = resolveAndroidVariant('development', env).expo;
  const me = await graphql(token, 'query { me { username } }');
  const username = me?.data?.me?.username;
  if (!username) throw new Error('Expo token did not resolve an account');

  const project = await graphql(
    token,
    `query($appId: String!) {
      app { byId(appId: $appId) { id slug fullName ownerAccount { name } } }
    }`,
    { appId: preview.extra?.eas?.projectId || EXPECTED_PROJECT_ID },
  );
  const remote = project?.data?.app?.byId;
  if (!remote) throw new Error('Configured Preview EAS project id was not found');

  async function lookup(slug) {
    const data = await graphql(
      token,
      `query($fullName: String!) { app { byFullName(fullName: $fullName) { id slug fullName } } }`,
      { fullName: `@${EXPECTED_OWNER}/${slug}` },
    );
    if (data?.errors?.length) return null;
    return data?.data?.app?.byFullName || null;
  }

  const previewSlugProject = await lookup(preview.slug);
  const mismatches = [];
  if (preview.owner !== EXPECTED_OWNER) mismatches.push('local Preview owner');
  if (preview.extra?.eas?.projectId !== EXPECTED_PROJECT_ID) mismatches.push('local Preview project id');
  if (remote.ownerAccount?.name !== EXPECTED_OWNER) mismatches.push('remote project owner');
  if (remote.id !== EXPECTED_PROJECT_ID) mismatches.push('remote project id');
  if (preview.slug !== 'anychess' || preview.slug !== remote.slug) {
    mismatches.push(`Preview slug ${preview.slug} != remote slug ${remote.slug}`);
  }
  if (preview.android?.package !== PREVIEW.package || preview.scheme !== PREVIEW.scheme) {
    mismatches.push('Preview package or scheme changed');
  }
  if (!previewSlugProject || previewSlugProject.id !== EXPECTED_PROJECT_ID) {
    mismatches.push(`Expo project @${EXPECTED_OWNER}/${preview.slug} does not match the existing project id`);
  }
  // Dev stays on the local Metro path. No extra Expo project is required.
  if (dev.extra?.eas?.projectId) mismatches.push('Dev must not attach an Expo project id');
  if (dev.slug !== DEV.slug || dev.scheme !== DEV.scheme || dev.android?.package !== DEV.package) {
    mismatches.push('Dev local identity changed');
  }

  return {
    tokenUser: username,
    owner: remote.ownerAccount?.name,
    projectId: remote.id,
    remoteSlug: remote.slug,
    remoteFullName: remote.fullName,
    previewSlug: preview.slug,
    previewPackage: PREVIEW.package,
    devSlug: dev.slug,
    devPackage: DEV.package,
    previewSlugProject: previewSlugProject?.fullName || null,
    devRequiresExpoProject: false,
    mismatches,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await checkPreviewExpoProject();
    console.log(`[anychess preview] Expo token user ${result.tokenUser}`);
    console.log(`[anychess preview] remote project ${result.remoteFullName} slug=${result.remoteSlug} owner=${result.owner}`);
    console.log(`[anychess preview] local Preview slug=${result.previewSlug} package=${result.previewPackage}`);
    console.log(`[anychess preview] local Dev slug=${result.devSlug} package=${result.devPackage} metro-only`);
    if (result.mismatches.length) {
      for (const item of result.mismatches) console.error(`[anychess preview] Expo mismatch: ${item}`);
      console.error('[anychess preview] Remote Expo projects were not modified.');
      process.exitCode = 1;
    } else {
      console.log('[anychess preview] Expo slug, project id, and owner match');
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Expo project check failed');
    process.exitCode = 1;
  }
}
