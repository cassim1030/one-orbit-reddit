// Safe adapter over @devvit/web/client.
//
// The Devvit client bridge only exists inside a Reddit web view. Outside it
// (local preview, tests) every call must degrade gracefully instead of
// throwing, so the bridge is loaded with a dynamic import wrapped in
// try/catch, and every effect has a plain-web fallback.
'use strict';

let bridgePromise = null;

function loadBridge() {
  if (!bridgePromise) {
    bridgePromise = import('@devvit/web/client')
      .then((mod) => mod)
      .catch(() => null);
  }
  return bridgePromise;
}

/** The Devvit client context, or null when not running inside Reddit. */
export async function getClientContext() {
  try {
    const b = await loadBridge();
    if (!b || !b.context) return null;
    return b.context;
  } catch (e) {
    return null;
  }
}

/**
 * The UTC date this post is for, from the post's postData (set when the
 * daily post was created). Null when unavailable.
 */
export async function getPostDate() {
  const ctx = await getClientContext();
  const d = ctx && ctx.postData && ctx.postData.date;
  return typeof d === 'string' ? d : null;
}

/**
 * Open the game entrypoint in expanded mode. Returns true when the request
 * was handed to Devvit; false when there is no bridge (caller should fall
 * back to navigating to game.html).
 */
export async function expandToGame(event) {
  try {
    const b = await loadBridge();
    if (b && typeof b.requestExpandedMode === 'function') {
      b.requestExpandedMode(event, 'game');
      return true;
    }
  } catch (e) {
    /* fall through */
  }
  return false;
}

/** Toast via Devvit when available; otherwise a small DOM toast. */
export async function toast(text) {
  try {
    const b = await loadBridge();
    if (b && typeof b.showToast === 'function') {
      b.showToast(text);
      return;
    }
  } catch (e) {
    /* fall through */
  }
  const el = document.createElement('div');
  el.className = 'oo-toast';
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2200);
}

/**
 * Share the result text.
 *
 * Order matters (2026-12-01 playtest: desktop Share did nothing visible):
 * 1. Web Share API first — it always shows a visible sheet where it
 *    exists, and a user dismissal (AbortError) is a cancel, not a failure.
 * 2. Devvit's own share sheet (showShareSheet) for Reddit web views
 *    without navigator.share. Note: on desktop web the Reddit client may
 *    handle this effect by silently copying the post link instead of
 *    showing a sheet, which is why it is not first.
 * 3. Clipboard fallback with the result text itself.
 *
 * Devvit Web has a share API (showShareSheet) but NO comment-posting API,
 * so "paste it in a comment" via the clipboard is the only way to get the
 * result card into a comment.
 *
 * Returns 'shared' | 'copied' | 'cancelled' | 'failed'.
 */
export async function shareResult(text) {
  try {
    if (typeof navigator !== 'undefined' && navigator.share) {
      await navigator.share({ title: 'ONE ORBIT', text });
      return 'shared';
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return 'cancelled';
    /* blocked or unavailable — fall through */
  }
  try {
    const b = await loadBridge();
    if (b && typeof b.showShareSheet === 'function') {
      await b.showShareSheet({ title: 'ONE ORBIT', text });
      return 'shared';
    }
  } catch (e) {
    /* fall through to clipboard */
  }
  return copyText(text);
}

/** Copy text to the clipboard, with a textarea fallback. */
export async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return 'copied';
    }
  } catch (e) {
    /* fall through */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return 'copied';
  } catch (e) {
    return 'failed';
  }
}
