// Creates the daily ONE ORBIT post for a subreddit.
// Used by the scheduler (midnight UTC), the moderator menu item, and the
// onAppInstall trigger. Idempotent: at most one post per UTC day — the
// scheduler may retry, and the menu item may be tapped twice.
import { reddit } from '@devvit/web/server';
import { prettyDate, todayString } from '../shared/daily.js';
import type { Store } from './store.js';

export interface DailyPostResult {
  date: string;
  skipped: boolean;
  postId?: string;
  postUrl?: string;
}

export async function createDailyPost(store: Store, subredditName: string): Promise<DailyPostResult> {
  const date = todayString();
  const last = await store.getLastDailyPost();
  if (last === date) {
    return { date, skipped: true };
  }
  const post = await reddit.submitCustomPost({
    subredditName,
    title: `ONE ORBIT — Daily Orbit · ${prettyDate(date)}`,
    entry: 'default',
    postData: { date },
    textFallback: {
      text:
        `ONE ORBIT daily challenge for ${prettyDate(date)}.\n\n` +
        'One button. One orbit. One tap flips your direction — collect stars, dodge rocks. ' +
        'The same orbit for everyone today. Play, then share your result card in the comments!',
    },
  });
  await store.setLastDailyPost(date);
  return { date, skipped: false, postId: post.id, postUrl: post.url };
}
