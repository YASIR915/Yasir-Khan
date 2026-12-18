import { AttendanceLog } from '../types/erp';

const NOTIFIED_PREFIX = 'atlas_9am_notif_sent_';

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestAttendanceNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (!isNotificationSupported()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function sendAttendanceNotification(input: {
  title: string;
  body: string;
  tag?: string;
}): Promise<boolean> {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }
  const tag = input.tag || 'atlas-9am-hazri';
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(input.title, {
          body: input.body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag,
        });
        return true;
      }
    }
    new Notification(input.title, {
      body: input.body,
      icon: '/pwa-192x192.png',
      tag,
    });
    return true;
  } catch {
    return false;
  }
}

const NOTIFIED_9AM_PREFIX = 'atlas_9am_notif_sent_';
const NOTIFIED_5PM_PREFIX = 'atlas_5pm_notif_sent_';

export function hasSentNineAmNotifToday(uid: string, dateKey: string): boolean {
  try {
    return localStorage.getItem(`${NOTIFIED_9AM_PREFIX}${uid}`) === dateKey;
  } catch {
    return false;
  }
}

export function markNineAmNotifSentToday(uid: string, dateKey: string): void {
  try {
    localStorage.setItem(`${NOTIFIED_9AM_PREFIX}${uid}`, dateKey);
  } catch {
    // ignore storage limits
  }
}

export function hasSentFivePmNotifToday(uid: string, dateKey: string): boolean {
  try {
    return localStorage.getItem(`${NOTIFIED_5PM_PREFIX}${uid}`) === dateKey;
  } catch {
    return false;
  }
}

export function markFivePmNotifSentToday(uid: string, dateKey: string): void {
  try {
    localStorage.setItem(`${NOTIFIED_5PM_PREFIX}${uid}`, dateKey);
  } catch {
    // ignore storage limits
  }
}

function getCurrentHHMM(now = new Date()): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function isNineAmReminderDue(params: {
  now?: Date;
  todayLog: AttendanceLog | null;
  scheduledAreaToday?: string;
}): boolean {
  if (getCurrentHHMM(params.now) < '09:00') return false;
  if (params.todayLog) return false;
  const areaUpper = (params.scheduledAreaToday || '').trim().toUpperCase();
  if (areaUpper === 'OFF' || areaUpper === 'LEAVE' || areaUpper === 'HOLIDAY') {
    return false;
  }
  return true;
}

export function isFivePmReminderDue(params: {
  now?: Date;
  todayLog: AttendanceLog | null;
  scheduledAreaToday?: string;
}): boolean {
  if (getCurrentHHMM(params.now) < '17:00') return false;
  if (params.todayLog?.hazriStatus === 'off' || params.todayLog?.windowStatus === 'off') {
    return false;
  }
  if (params.todayLog?.cp5pmTime) {
    return false;
  }
  const areaUpper = (params.scheduledAreaToday || '').trim().toUpperCase();
  if (areaUpper === 'OFF' || areaUpper === 'LEAVE' || areaUpper === 'HOLIDAY') {
    return false;
  }
  return true;
}

export function playReminderChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.08, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };
    playTone(880, now, 0.16);
    playTone(1046.5, now + 0.18, 0.22);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 800);
  } catch {
    // Autoplay audio blocked until user interaction
  }
}

