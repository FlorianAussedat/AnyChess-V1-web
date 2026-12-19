/**
 * End-of-line Review actions + hub / manage contracts.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

describe('learning folder scope', () => {
  it('asks for a folder before listing PGNs', () => {
    const learn = read('app/openings/learn.tsx');
    assert.match(learn, /learn-folder-/);
    assert.match(learn, /openings\.pgnFileCount/);
    assert.match(learn, /\/openings\/\$\{encodeURIComponent\(folder\.id\)\}/);
    assert.doesNotMatch(learn, /getAllFiles/);
    assert.doesNotMatch(learn, /LearningPgnCard/);
    assert.doesNotMatch(learn, /recordOpeningRevisionResult/);
  });

  it('lists only the opened folder and titles it with Apprentissage', () => {
    const folder = read('app/openings/[folderId].tsx');
    assert.match(folder, /learningFilesInFolder\(getSubtreeFiles\(folderId\), folderId, folders\)/);
    assert.match(folder, /openings\.learn/);
    assert.match(folder, /learn-folder-title/);
    assert.match(folder, /\/openings\/study\?fileId=/);
    assert.doesNotMatch(folder, /getAllFiles/);
    assert.doesNotMatch(folder, /openings\.learnPgns/);
    // Forbid folderName as a navigation query param (not the progress-card prop).
    assert.doesNotMatch(folder, /[?&]folderName=/);
    assert.doesNotMatch(folder, /recordOpeningRevisionResult/);
  });
});

describe('openings hub', () => {
  it('offers Review, Learning and PGN management only', () => {
    const index = read('app/openings/index.tsx');
    assert.match(index, /openings-hub-review/);
    assert.match(index, /openings-hub-learn/);
    assert.match(index, /openings-manage-pgn-btn/);
    assert.doesNotMatch(index, /review-all-btn/);
    assert.doesNotMatch(index, /review-white-btn/);
    assert.doesNotMatch(index, /review-black-btn/);
    assert.doesNotMatch(index, /OpeningsReviewBlock/);
  });
});

describe('review screen', () => {
  it('shows the two exercises, pool summary, and no file CRUD', () => {
    const src = read('app/openings/review.tsx');
    assert.match(src, /review-play-btn/);
    assert.match(src, /review-continue-btn/);
    assert.match(src, /review-pool-summary/);
    assert.match(src, /review-pool-list/);
    assert.match(src, /useState\(false\)/);
    assert.match(src, /chevron-down/);
    assert.match(src, /countReviewLines\(entries\)/);
    assert.match(src, /resolveNextReviewPick/);
    assert.match(src, /review-manage-link/);
    const playAt = src.indexOf('review-play-btn');
    const poolAt = src.indexOf('review-pool-list');
    assert.ok(playAt > 0 && poolAt > playAt);
    assert.doesNotMatch(src, /importPgn/);
    assert.doesNotMatch(src, /deletePgn/);
    assert.doesNotMatch(src, /NameModal/);
  });
});

describe('line-complete actions', () => {
  it('offers Stockfish, analyse, study and next line at the last PGN move', () => {
    const panel = read('components/openings/TheoryDecisionPanel.tsx');
    const actions = read('lib/openingExerciseNav/endActions.ts');
    assert.match(panel, /line-complete/);
    assert.match(actions, /continueVsEngineShort/);
    assert.match(actions, /analyzeGame/);
    assert.match(actions, /viewCourse/);
    assert.match(actions, /nextLine/);
    assert.match(actions, /theory-next-line/);
  });

  it('play reloads a new pool line without returning to the menu', () => {
    const play = read('app/openings/play.tsx');
    assert.match(play, /onRequestNextLine/);
    // Lot 12D unified pick uses the live resolver; pathSans carries the line.
    assert.match(play, /resolveNextReviewPickLive/);
    assert.match(play, /pathSans/);
  });
});

describe('ephemeral study training', () => {
  it('study launches play/continue with an in-memory filter', () => {
    const study = read('app/openings/study.tsx');
    assert.match(study, /setEphemeralOpeningSession/);
    assert.match(study, /origin: 'study'/);
    assert.match(study, /opening-study-play-line/);
    assert.match(study, /opening-study-continue-line/);
    assert.doesNotMatch(study, /setFileEnabled/);
    assert.doesNotMatch(study, /setFolderEnabled/);
  });

  it('clears the parked line through leaveEphemeralOpeningExercise on every exit', () => {
    const layout = read('app/_layout.tsx');
    const hook = read('hooks/useReleaseEphemeralOpeningSession.ts');
    const play = read('app/openings/play.tsx');
    const continueLine = read('app/openings/continue.tsx');
    const screen = read('components/OpeningGameScreen.tsx');
    const session = read('lib/repertoire/ephemeralOpeningSession.ts');

    assert.match(layout, /useReleaseEphemeralOpeningSession/);
    assert.match(hook, /releaseEphemeralOpeningSessionIfLeaving/);
    assert.match(session, /function leaveEphemeralOpeningExercise/);
    assert.match(session, /function releaseEphemeralOpeningSessionIfLeaving/);
    assert.match(session, /function ephemeralSessionForOrigin/);
    assert.match(play, /ephemeralSessionForOrigin\(fromOrigin\)/);
    assert.match(play, /leaveEphemeralOpeningExercise/);
    assert.match(continueLine, /ephemeralSessionForOrigin\(fromOrigin\)/);
    assert.match(continueLine, /leaveEphemeralOpeningExercise/);
    assert.match(screen, /leaveEphemeralOpeningExercise/);
    assert.match(screen, /router\.push\(opened\.href\)/);
    assert.match(screen, /\/openings\/study\?fileId=/);
    // Resume after “Voir le cours” / analyzer may read the parked attempt id.
    assert.match(play, /resumeAttemptId|getEphemeralOpeningSession/);
    assert.match(continueLine, /resumeAttemptId|getEphemeralOpeningSession|parkOpeningExerciseAttempt/);
    assert.match(screen, /parkOpeningExerciseAttempt/);
    assert.match(screen, /buildViewCourseHref/);
  });
});

describe('pedagogical reader is openings-specific', () => {
  it('study does not use the general parties analyzer as the opening reader', () => {
    const study = read('app/openings/study.tsx');
    assert.match(study, /createOpeningStudyState/);
    assert.match(study, /OpeningStudyCommentText/);
    assert.match(study, /OpeningStudyNotation/);
    assert.doesNotMatch(study, /SharedGameReaderView/);
    assert.doesNotMatch(study, /\/parties\/analyzer/);
  });

  it('manage view opens the pedagogical reader', () => {
    const manage = `${read('app/openings/manage.tsx')}\n${read('components/openings/ManageOpeningTree.tsx')}`;
    assert.match(manage, /\/openings\/study\?fileId=/);
    assert.match(manage, /needsOppositeSideMoveConfirm/);
  });
});

describe('opening PGN editor', () => {
  it('keeps both study tabs and auto-switches on node change', () => {
    const study = read('app/openings/study.tsx');
    assert.match(study, /opening-study-tab-comments/);
    assert.match(study, /opening-study-tab-notation/);
    assert.match(study, /preferredStudyTab/);
    assert.match(study, /lastAutoTabNodeId/);
    assert.match(study, /opening-study-annotate/);
    assert.match(study, /openings\.annotateThisPgn/);
  });

  it('study actions follow board navigation and share one scroll with comments and notation', () => {
    const study = read('app/openings/study.tsx');
    const comments = read('components/openings/OpeningStudyCommentText.tsx');
    const notation = read('components/openings/OpeningStudyNotation.tsx');
    assert.match(study, /testID="opening-study-scroll"/);
    assert.match(study, /<ScrollView/);
    assert.doesNotMatch(study, /commentBox/);
    assert.doesNotMatch(study, /flex: 1, minHeight: 80/);
    assert.doesNotMatch(study, /position:\s*'absolute'/);
    assert.doesNotMatch(study, /position:\s*'sticky'/);
    const commentsIdx = study.indexOf('opening-study-comments');
    const notationComp = study.indexOf('<OpeningStudyNotation');
    const playIdx = study.indexOf('opening-study-play-line');
    const continueIdx = study.indexOf('opening-study-continue-line');
    const scrollClose = study.lastIndexOf('</ScrollView>');
    assert.ok(playIdx > 0 && playIdx < commentsIdx);
    assert.ok(notationComp > playIdx && notationComp < scrollClose);
    assert.ok(playIdx < continueIdx);
    assert.ok(continueIdx < scrollClose);
    assert.doesNotMatch(comments, /numberOfLines/);
    assert.doesNotMatch(notation, /ScrollView/);
    assert.doesNotMatch(notation, /maxHeight/);
  });

  it('manage offers create, annotate and export without hiding other actions', () => {
    const manage = `${read('app/openings/manage.tsx')}\n${read('components/openings/ManageOpeningTree.tsx')}`;
    assert.match(manage, /create-pgn-btn/);
    assert.match(manage, /annotate-pgn-/);
    assert.match(manage, /export-pgn-/);
    assert.match(manage, /view-pgn-/);
    assert.match(manage, /rename-pgn-/);
    assert.match(manage, /move-pgn-/);
    assert.match(manage, /toggle-pgn-/);
    assert.match(manage, /delete-pgn-/);
    assert.match(manage, /\/openings\/annotate\?fileId=/);
  });

  it('manage groups import, create and edit PGN actions under a wrapping title', () => {
    const manage = read('app/openings/manage.tsx');
    const header = read('components/ScreenHeader.tsx');
    assert.match(manage, /openings\.manageTitle/);
    assert.match(manage, /titleNumberOfLines=\{2\}/);
    assert.match(header, /titleNumberOfLines/);
    assert.match(manage, /opening-pgn-actions/);
    assert.match(manage, /import-pgn-root-btn/);
    assert.match(manage, /create-pgn-btn/);
    assert.match(manage, /edit-pgn-root-btn/);
    const createAt = manage.indexOf('create-pgn-btn');
    const editAt = manage.indexOf('edit-pgn-root-btn');
    const importAt = manage.indexOf('import-pgn-root-btn');
    assert.ok(createAt > 0 && createAt < editAt && editAt < importAt);
    const whiteAt = manage.indexOf('openings.sectionWhite');
    const blackAt = manage.indexOf('openings.sectionBlack');
    const unfiledAt = manage.indexOf('openings-unfiled-section');
    assert.ok(whiteAt > 0 && whiteAt < blackAt && blackAt < unfiledAt);
    assert.match(manage, /openings\.importOpeningPgn/);
    assert.match(manage, /openings\.createOpeningPgn/);
    assert.match(manage, /openings\.editOpeningPgn/);
    assert.doesNotMatch(manage, /t\('openings\.importPgn'\)/);
    assert.doesNotMatch(manage, /t\('openings\.createPgn'\)/);
    assert.doesNotMatch(manage, /t\('openings\.new'\)/);
    assert.match(manage, /create-folder-btn/);
    assert.match(manage, /folderFab/);
    assert.match(manage, /openings\.createFolderA11y/);
  });

  it('edit opening PGN parks the picked file in the existing annotate editor', () => {
    const manage = read('app/openings/manage.tsx');
    const annotate = read('app/openings/annotate.tsx');
    const parked = read('lib/openingStudy/parkExternalOpeningPgn.ts');
    assert.match(manage, /pickOpeningPgn\('edit'\)/);
    assert.match(manage, /parkExternalOpeningPgn/);
    assert.match(manage, /\/openings\/annotate\?external=1/);
    assert.match(manage, /maxSelection=\{pgnPickMode === 'edit' \? 1/);
    assert.match(parked, /loadEditorSessionFromPgn/);
    assert.match(parked, /kind: 'external-edit'/);
    assert.doesNotMatch(parked, /importPgn/);
    assert.match(annotate, /EXTERNAL_OPENING_EDITOR_HANDOFF/);
    assert.match(annotate, /FolderPickModal/);
    assert.match(annotate, /handoff: externalHandoff/);
  });

  it('annotate screen saves to AnyChess, exports PGN and warns on unsaved leave', () => {
    const annotate = read('app/openings/annotate.tsx');
    assert.match(annotate, /createEmptyEditorSession/);
    assert.match(annotate, /loadEditorSessionFromPgn/);
    assert.match(annotate, /opening-annotate-save/);
    assert.match(annotate, /opening-annotate-export/);
    assert.match(annotate, /opening-unsaved-modal/);
    assert.match(annotate, /opening-confirm-variation/);
    assert.match(annotate, /opening-annotate-comment/);
    assert.match(annotate, /replacePgn/);
    assert.match(annotate, /importPgn/);
    assert.match(annotate, /editorAppendMove/);
    assert.match(annotate, /opening-annotate-analyze/);
    assert.match(annotate, /openEditorPositionInAnalyzer/);
    assert.match(annotate, /setParkedOpeningEditor/);
    assert.match(annotate, /takeParkedOpeningEditor/);
    assert.doesNotMatch(annotate, /textarea.*pgn/i);
  });

  it('analyzer offers return/add-line from the editor and create-study otherwise', () => {
    const analyzer = read('app/parties/analyzer.tsx');
    assert.match(analyzer, /OPENING_EDITOR_ANALYZER_SOURCE/);
    assert.match(analyzer, /anyliseur-return-editor/);
    assert.match(analyzer, /anyliseur-add-analyzed-line/);
    assert.match(analyzer, /graftAnalyzedLineOntoParkedEditor/);
    assert.match(analyzer, /anyliseur-create-opening-study/);
    assert.match(analyzer, /CreateOpeningStudyModal/);
    assert.match(analyzer, /createStudyFromHere/);
    const clickStart = analyzer.indexOf('getLegalDestinations');
    const clickEnd = analyzer.indexOf('canReturnToOrigin');
    const clickBlock = analyzer.slice(clickStart, clickEnd);
    assert.match(clickBlock, /useBoardTouchSelection/);
    assert.doesNotMatch(clickBlock, /fromOpeningEditor/);
    assert.doesNotMatch(clickBlock, /OPENING_EDITOR_ANALYZER_SOURCE/);
  });
});
