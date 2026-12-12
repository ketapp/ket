// A review of a pull request, posted on GitHub from the phone (desktop 1.47)
// as GitHub's Review changes does: a comment on the whole of it, and on
// another's, approving it or asking for changes. GitHub takes only comments
// on one's own, so there the choice doesn't show.
//
// A sheet over the pull request's screen, opened from its bar's menu, as
// Rename is (see rename/[host]/[worktree].tsx): it animates itself in and out
// and leaves the stack once it is down, and the screen reads the pull request
// again when it is come back to. Once posted, its button turns toast for a
// moment before the sheet goes.

import { PullRequestReview_Verdict } from '@ket/remote';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { SheetPanel } from '../../components/Sheet';
import { Button, ProgressToast, Prose, Segmented, field } from '../../components/ui';
import type { PullRequestAt } from '../../lib/connection';
import { useHost } from '../../lib/hosts';
import { sentence } from '../../lib/text';
import { font, scaled, size, t } from '../../lib/theme';

/** How long "Review posted" stands before the sheet goes down. */
const POSTED_HOLD_MS = 1200;

type Said = 'comment' | 'approve' | 'changes';

const VERDICTS: Record<Said, PullRequestReview_Verdict> = {
  comment: PullRequestReview_Verdict.COMMENTED,
  approve: PullRequestReview_Verdict.APPROVED,
  changes: PullRequestReview_Verdict.CHANGES_REQUESTED,
};

export default function ReviewPullRequest() {
  // The pull request as its screen names it — a worktree's, or a project's
  // by number, in `repo` when that is another of its owner's — with who it
  // was read as and who opened it.
  const params = useLocalSearchParams<{
    host: string;
    worktree?: string;
    project?: string;
    number: string;
    repo?: string;
    viewer?: string;
    author?: string;
  }>();
  const conn = useHost(params.host);
  const at: PullRequestAt = params.worktree
    ? decodeURIComponent(params.worktree)
    : { projectId: decodeURIComponent(params.project ?? ''), number: BigInt(params.number), repo: params.repo ?? '' };
  const viewer = params.viewer ?? '';
  // GitHub takes only comments on one's own pull request.
  const judges = viewer !== '' && viewer !== (params.author ?? '');
  const [body, setBody] = useState('');
  const [said, setSaid] = useState<Said>('comment');
  const verdict = judges ? said : 'comment';
  // Approving needs nothing said; a comment, or changes asked for, does.
  const empty = body.trim() === '' && verdict !== 'approve';
  const [posting, setPosting] = useState<'no' | 'going' | 'done'>('no');
  const [refusal, setRefusal] = useState('');
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (posting !== 'done') return;
    const hold = setTimeout(() => setLeaving(true), POSTED_HOLD_MS);
    return () => clearTimeout(hold);
  }, [posting]);

  const post = async () => {
    if (!conn || posting !== 'no' || empty) return;
    setPosting('going');
    setRefusal('');
    const why = await conn
      .reviewPullRequest(at, VERDICTS[verdict], body.trim())
      .catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    if (why) {
      setPosting('no');
      setRefusal(sentence(why));
    } else setPosting('done');
  };
  const gone = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  return (
    <SheetPanel
      open={!leaving}
      onClose={() => setLeaving(true)}
      onGone={gone}
      title="Your review"
      detail={[`Pull request #${params.number}`, viewer ? `as ${viewer}` : ''].filter(Boolean).join(' · ')}
    >
      <View style={styles.part}>
        <Text style={styles.label}>Comment</Text>
        {/* As tall as what it says, never scrolled inside, as a backlog
            note's is: the sheet scrolls. */}
        <TextInput
          value={body}
          onChangeText={(next) => {
            setBody(next);
            setRefusal('');
          }}
          placeholder="Leave a comment"
          placeholderTextColor={t.faint}
          multiline
          scrollEnabled={false}
          autoFocus
          editable={posting === 'no'}
          accessibilityLabel="Comment"
          style={[field, styles.body]}
        />
      </View>
      {judges ? (
        <Segmented<Said>
          segments={[
            { key: 'comment', label: 'Comment' },
            { key: 'approve', label: 'Approve' },
            { key: 'changes', label: 'Request changes' },
          ]}
          value={said}
          onChange={setSaid}
          disabled={posting !== 'no'}
        />
      ) : null}
      {refusal ? (
        <Prose color={t.failed} style={styles.refusal}>
          {refusal}
        </Prose>
      ) : null}
      {posting === 'no' ? (
        <Button kind="primary" title="Post review" disabled={!conn || empty} onPress={() => void post()} />
      ) : (
        <ProgressToast words={posting === 'done' ? 'Review posted' : 'Posting review'} done={posting === 'done'} />
      )}
    </SheetPanel>
  );
}

const styles = StyleSheet.create({
  part: { gap: 6 },
  label: { fontFamily: font.proseMedium, fontSize: size.detail, color: t.dim, paddingHorizontal: 2 },
  body: { height: undefined, minHeight: 66, paddingTop: 10, paddingBottom: 10, lineHeight: scaled(21), textAlignVertical: 'top' },
  refusal: { fontSize: size.detail },
});
