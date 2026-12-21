import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { Task } from './domain';

// Checked against expo/expo sdk-58 Notifications.types.ts (DATE + bestEffort).
const CHANNEL = 'task-reminders';
const OWNER = 'launcher-task-v1';
const PREFIX = 'launcher-task:';

export const getPermissionStatus = () => Notifications.getPermissionsAsync();

export async function setupNotifications(): Promise<void> {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true, shouldShowList: true,
      shouldPlaySound: true, shouldSetBadge: false,
    }),
  });
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: '任务提醒', importance: Notifications.AndroidImportance.DEFAULT,
      sound: 'default',
    });
  }
}

/** Only call from an explicit user action, never from create/reconcile. */
export async function requestPermission() {
  await setupNotifications();
  return Notifications.requestPermissionsAsync();
}

export interface ReconcileResult {
  notificationIds: Map<string, string | null>;
  errors: string[];
}

/** Caller serializes with DB writes and persists the returned IDs. Never requests permission.
 * Owned metadata permits recovery even if the process died between schedule and DB update.
 */
export async function reconcile(tasks: Task[], now = Date.now()): Promise<ReconcileResult> {
  const result: ReconcileResult = {
    notificationIds: new Map(tasks.map(task => [task.id, null])), errors: [],
  };
  await setupNotifications();
  const permission = await getPermissionStatus();
  const allowed = permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const desired = new Map(tasks.filter(task => allowed && task.completedAt === null && task.reminderAt !== null && task.reminderAt > now).map(task => [task.id, task]));
  const blocked = new Set<string>();
  for (const request of scheduled) {
    const data = request.content.data;
    const referenced = tasks.find(task => task.notificationId === request.identifier);
    if (data?.owner !== OWNER && !request.identifier.startsWith(PREFIX) && !referenced) continue;
    const taskId = typeof data?.taskId === 'string' ? data.taskId : referenced?.id;
    const task = taskId ? desired.get(taskId) : undefined;
    if (task && data?.reminderAt === task.reminderAt && request.content.title === task.title && !result.notificationIds.get(task.id)) {
      result.notificationIds.set(task.id, request.identifier);
      continue;
    }
    try {
      await Notifications.cancelScheduledNotificationAsync(request.identifier);
    } catch (error) {
      if (taskId) blocked.add(taskId);
      result.errors.push(`取消旧提醒失败: ${String(error)}`);
    }
  }
  for (const task of desired.values()) {
    if (result.notificationIds.get(task.id) || blocked.has(task.id)) continue;
    try {
      // Deterministic per-task identifier also makes crash/retry idempotent.
      const identifier = await Notifications.scheduleNotificationAsync({
        identifier: PREFIX + task.id,
        content: { title: task.title, sound: 'default', data: { owner: OWNER, taskId: task.id, reminderAt: task.reminderAt } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: task.reminderAt!, channelId: CHANNEL, delivery: 'bestEffort' },
      });
      result.notificationIds.set(task.id, identifier);
    } catch (error) {
      result.errors.push(`安排提醒失败: ${String(error)}`);
    }
  }
  return result;
}
