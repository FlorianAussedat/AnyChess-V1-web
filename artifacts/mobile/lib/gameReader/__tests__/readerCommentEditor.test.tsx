import assert from 'node:assert/strict';
import { register } from 'node:module';
import { it } from 'node:test';
import React from 'react';

register('../../files/__tests__/fileUiLoader.mjs', import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { create, act } = await import('react-test-renderer');
const { ReaderCommentEditor } = await import('../../../components/gameReader/ReaderCommentEditor.tsx');

it('edits and deletes the comment of the current move', async () => {
  const commits: Array<[string, string]> = [];
  let view!: ReturnType<typeof create>;
  await act(async () => {
    view = create(<ReaderCommentEditor nodeId="n1" comment="Avant" onCommit={(id, text) => commits.push([id, text])} />);
  });
  const find = (testID: string) => view.root.findAll((n) => n.props.testID === testID)[0]!;
  await act(async () => find('reader-comment-edit').props.onPress());
  await act(async () => find('reader-comment-input').props.onChangeText('Après'));
  await act(async () => find('reader-comment-save').props.onPress());
  await act(async () => find('reader-comment-edit').props.onPress());
  await act(async () => find('reader-comment-delete').props.onPress());
  assert.deepEqual(commits, [['n1', 'Après'], ['n1', '']]);
  await act(async () => view.unmount());
});
