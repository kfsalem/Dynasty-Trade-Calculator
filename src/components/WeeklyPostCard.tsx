import { useMemo } from 'react';
import type { WeeklyPost } from '../engine/weeklyPost';
import { postLines } from '../lib/postText';
import { ChatPost } from './ChatPost';

interface Props {
  post: WeeklyPost;
  leagueName: string;
  leagueId: string;
}

/**
 * The last finished week, written up for the league chat (#169).
 *
 * The League tab's register applies: real results and the app's own grades,
 * and no predictions.
 */
export function WeeklyPostCard({ post, leagueName, leagueId }: Props) {
  const lines = useMemo(() => postLines(post, leagueName), [post, leagueName]);
  return (
    <ChatPost
      id="weekly-post-title"
      heading={`Week ${post.week}, for the league chat`}
      note="Every line is the league's own results or the app's own grades. None of it is a prediction."
      lines={lines}
      leagueId={leagueId}
      fileName={`${leagueName}-week-${post.week}`}
    />
  );
}
