import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { supabase } from '../supabase';
import { fetchOwnProfile } from './profileReads';

const DREAM_REMINDER_ID = 99001;

const isNative = () => Capacitor.isNativePlatform();
// Pushes go out through Apple's service only. On Android the push plugin needs
// Firebase, which this app has no setup for, and `register()` crashes the app
// without it. Android keeps the reminders and alerts the phone makes itself.
const hasNativePush = () => isNative() && Capacitor.getPlatform() === 'ios';

const getActivityNotificationCopy = (entry = {}) => {
  const actor = entry.actorDisplayName || 'Someone';
  const dreamTitle = entry.dreamTitleSnapshot || 'your dream';
  switch (entry.type) {
    case 'follow':
      return { title: `${actor} followed you`, body: 'Open Nightlink to see their profile.' };
    case 'reply':
      return { title: `${actor} replied`, body: `On ${dreamTitle}` };
    case 'comment':
      return { title: `${actor} commented`, body: `On ${dreamTitle}` };
    case 'commentReaction':
      return { title: `${actor} reacted to your comment`, body: entry.emoji ? `Reaction: ${entry.emoji}` : 'Open Nightlink to see details.' };
    case 'reaction':
      return { title: `${actor} reacted to your dream`, body: entry.emoji ? `Reaction: ${entry.emoji}` : `On ${dreamTitle}` };
    case 'dreamUpdate':
      return { title: `${actor} posted an update`, body: `On ${dreamTitle}` };
    case 'mention':
    default:
      return { title: `${actor} mentioned you`, body: `In ${dreamTitle}` };
  }
};

const activityIdToNotificationId = (activityId = '') => {
  const safe = String(activityId || '0');
  let hash = 0;
  for (let i = 0; i < safe.length; i += 1) {
    hash = ((hash << 5) - hash) + safe.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash) % 2000000000;
};

// Puts this phone on the account's push list, in place of `replaces` when Apple
// has given it a new token. Writes nothing when the list is already right.
const upsertUserPushToken = async (userId, token, replaces = null) => {
  if (!userId || !token) return;
  const profile = await fetchOwnProfile(userId);
  // Unreadable: writing these back would wipe the other tokens and settings.
  if (!profile) return;

  const existingTokens = Array.isArray(profile?.fcm_tokens) ? profile.fcm_tokens : [];
  const listed = existingTokens.includes(token) && (!replaces || replaces === token || !existingTokens.includes(replaces));
  const enabled = profile.settings?.notificationsEnabled === true;
  if (listed && enabled) return;

  // No pushTimezone in settings: with one, the daily-reminders function would
  // send a morning reminder on top of the one the phone makes itself.
  const { error } = await supabase
    .from('profiles')
    .update({
      fcm_tokens: [...new Set([...existingTokens.filter((value) => value !== replaces), token])],
      ...(enabled ? {} : { settings: { ...(profile.settings || {}), notificationsEnabled: true } }),
    })
    .eq('id', userId);
  if (error) throw error;
};

const removeUserPushToken = async (userId, token) => {
  if (!userId || !token) return;
  const profile = await fetchOwnProfile(userId);
  if (!profile) return;
  const existingTokens = Array.isArray(profile?.fcm_tokens) ? profile.fcm_tokens : [];
  const nextTokens = existingTokens.filter((value) => value !== token);
  await supabase
    .from('profiles')
    .update({ fcm_tokens: nextTokens })
    .eq('id', userId);
};

const registerNativePushToken = async () => {
  return new Promise((resolve, reject) => {
    let resolved = false;

    (async () => {
      const registrationListener = await PushNotifications.addListener('registration', (token) => {
        if (resolved) return;
        resolved = true;
        registrationListener.remove();
        errorListener.remove();
        resolve(token?.value || null);
      });

      const errorListener = await PushNotifications.addListener('registrationError', (error) => {
        if (resolved) return;
        resolved = true;
        registrationListener.remove();
        errorListener.remove();
        reject(error);
      });

      setTimeout(() => {
        if (resolved) return;
        resolved = true;
        registrationListener.remove();
        errorListener.remove();
        resolve(null);
      }, 7000);

      await PushNotifications.register();
    })().catch((error) => {
      if (resolved) return;
      resolved = true;
      reject(error);
    });
  });
};

export async function getNotificationPermissionStatus() {
  if (isNative()) {
    if (!hasNativePush()) {
      const local = await LocalNotifications.checkPermissions();
      if (local.display === 'granted') return 'granted';
      if (local.display === 'denied') return 'denied';
      return 'default';
    }
    const push = await PushNotifications.checkPermissions();
    if (push.receive === 'granted') return 'granted';
    if (push.receive === 'denied') return 'denied';
    return 'default';
  }
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'denied';
  }
  return Notification.permission;
}

/**
 * Request notification permission and get native push token when available
 * @param {string} userId - The authenticated user's ID
 * @returns {Promise<string|null>} - Push token or enabled marker when permission granted
 */
export async function requestNotificationPermission(userId) {
  if (isNative()) {
    if (!hasNativePush()) {
      const localPermission = await LocalNotifications.requestPermissions();
      return localPermission.display === 'granted' ? 'enabled-local-only' : null;
    }
    const pushPermission = await PushNotifications.requestPermissions();
    const localPermission = await LocalNotifications.requestPermissions();
    if (pushPermission.receive !== 'granted' && localPermission.display !== 'granted') {
      return null;
    }

    // Without a token the phone still makes its own reminders and alerts.
    const token = await registerNativePushToken().catch((error) => {
      console.error('Apple gave this phone no push token', error);
      return null;
    });
    if (token) {
      await upsertUserPushToken(userId, token);
      localStorage.setItem('nightlink_push_token', token);
      return token;
    }
    return 'enabled-local-only';
  }

  if (typeof window === 'undefined' || !('Notification' in window)) return null;
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return null;

  const profile = userId ? await fetchOwnProfile(userId) : null;
  if (profile) {
    await supabase
      .from('profiles')
      .update({
        settings: {
          ...(profile.settings || {}),
          notificationsEnabled: true,
        },
      })
      .eq('id', userId);
  }

  return 'enabled-web';
}

/**
 * Takes this phone off the account's push list and clears its daily reminder,
 * before signing out, so whoever signs in next on it doesn't get this
 * account's notices. The account's own settings stay as they are, and
 * restoreDevicePush puts the phone back when this account signs in again.
 */
export async function forgetDeviceOnSignOut(userId) {
  if (!isNative()) return;
  const token = localStorage.getItem('nightlink_push_token');
  localStorage.removeItem('nightlink_push_token');
  await Promise.allSettled([
    token && userId ? removeUserPushToken(userId, token) : null,
    syncDailyDreamReminder(false),
  ]);
}

/**
 * Makes sure this phone is on the account's push list, when the account has
 * notifications on and the phone already allows them. Never asks for
 * permission. Runs on every start: Apple can change a phone's token, and the
 * server drops one that stops working.
 */
export async function restoreDevicePush(userId) {
  if (!hasNativePush() || !userId) return;
  const permission = await PushNotifications.checkPermissions();
  if (permission.receive !== 'granted') return;
  const token = await registerNativePushToken();
  if (!token) return;
  await upsertUserPushToken(userId, token, localStorage.getItem('nightlink_push_token'));
  localStorage.setItem('nightlink_push_token', token);
}

/**
 * Calls `open` with the page a tapped push is about. A tap that started the app
 * is held until something listens, so it isn't missed. Returns a way to stop.
 */
export function onPushTapped(open) {
  if (!hasNativePush()) return () => {};
  const listening = PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
    const { type, activityType } = notification?.data || {};
    if (type === 'report') open('/reports');
    else if (activityType) open('/activity');
  });
  return () => { listening.then((listener) => listener.remove()).catch(() => {}); };
}

/**
 * Disable notifications for the current device
 * @param {string} userId - The authenticated user's ID
 */
export async function disableNotifications(userId) {
  try {
    if (isNative()) {
      const token = localStorage.getItem('nightlink_push_token');
      if (token && userId) {
        await removeUserPushToken(userId, token);
      }
      localStorage.removeItem('nightlink_push_token');
      await syncDailyDreamReminder(false);
      return;
    }

    const profile = userId ? await fetchOwnProfile(userId) : null;
    if (profile) {
      const nextSettings = {
        ...(profile.settings || {}),
        notificationsEnabled: false,
      };

      await supabase
        .from('profiles')
        .update({
          settings: nextSettings,
        })
        .eq('id', userId);
    }
  } catch (error) {
    console.error('Error disabling notifications:', error);
    throw error;
  }
}

/**
 * Listen for foreground messages
 * @param {Function} callback - Function to call when message received
 */
export function onForegroundMessage(callback) {
  void callback;
  return () => {};
}

/**
 * Check if notifications are supported and enabled
 * @returns {boolean}
 */
export function areNotificationsSupported() {
  if (isNative()) return true;
  if (typeof window === 'undefined') return false;
  return 'Notification' in window;
}

/**
 * Check current notification permission status
 * @returns {'granted' | 'denied' | 'default'}
 */
export function getNotificationPermission() {
  if (isNative()) return 'default';
  if (typeof window === 'undefined' || !('Notification' in window)) return 'denied';
  return Notification.permission;
}

export async function syncDailyDreamReminder(enabled, hour = 9) {
  if (!isNative()) return;

  await LocalNotifications.cancel({ notifications: [{ id: DREAM_REMINDER_ID }] });
  if (!enabled) return;

  const permission = await LocalNotifications.checkPermissions();
  if (permission.display !== 'granted') {
    const requested = await LocalNotifications.requestPermissions();
    if (requested.display !== 'granted') return;
  }

  const safeHour = Math.max(0, Math.min(23, Math.round(hour)));
  await LocalNotifications.schedule({
    notifications: [{
      id: DREAM_REMINDER_ID,
      title: 'Did you have a dream?',
      body: 'Log it in Nightlink before it fades.',
      schedule: {
        on: { hour: safeHour, minute: 0 },
        repeats: true,
      },
      extra: { type: 'dream-reminder' },
    }],
  });
}

export async function pushActivityLocalNotification(entry) {
  if (!isNative() || !entry?.id) return;
  // This phone gets the same alert as a push, which shows while the app is open too.
  if (hasNativePush() && localStorage.getItem('nightlink_push_token')) return;

  const permission = await LocalNotifications.checkPermissions();
  if (permission.display !== 'granted') return;

  const copy = getActivityNotificationCopy(entry);
  await LocalNotifications.schedule({
    notifications: [{
      id: activityIdToNotificationId(entry.id),
      title: copy.title,
      body: copy.body,
      schedule: { at: new Date(Date.now() + 150) },
      extra: {
        type: 'activity',
        activityId: entry.id,
        dreamId: entry.dreamId || null,
      },
    }],
  });
}
