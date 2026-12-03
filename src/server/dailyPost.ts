// Creates the daily ONE ORBIT post for a subreddit.
// Used by the scheduler (midnight UTC), the moderator menu item, and the
// onAppInstall trigger. Idempotent: at most one post per UTC day — the
// scheduler may retry, and the menu item may be tapped twice.
import { reddit } from '@devvit/web/server';
import { prettyDate, todayString } from '../shared/daily.js';
import type { Store } from './store.js';

// Current build version, shown in the client version tag (game.html,
// splash.html) and in test-post titles. MUST match the version the Devvit
// CLI assigns on the next upload (auto-bump: 0.0.5 -> 0.0.6); verify the
// upload output before telling anyone the build is live.
export const APP_VERSION = 'v0.0.11';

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

// Creates a one-off test post with the current build, for retesting after
// an upload. Deliberately NOT idempotent and does NOT touch the daily
// store: the daily post is one-per-day, and a retest needs a fresh post
// (an existing post may keep serving a cached older build).
export async function createTestPost(subredditName: string, version: string): Promise<DailyPostResult> {
  const date = todayString();
  const post = await reddit.submitCustomPost({
    subredditName,
    title: `ONE ORBIT — Test build ${version}`,
    entry: 'default',
    postData: { date },
    textFallback: {
      text:
        `ONE ORBIT test build ${version} for ${prettyDate(date)}.\n\n` +
        'Same orbit, same rules — this post is for testing the current build only. ' +
        'The version tag in the bottom-left corner shows which build this post serves.',
    },
  });
  return { date, skipped: false, postId: post.id, postUrl: post.url };
}
