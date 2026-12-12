// The tap a held row gives as its menu opens, as iOS's own context menus do,
// and the one something done from the phone gives as it lands.

import * as Haptics from 'expo-haptics';

/** A held row's menu opening: one medium tap. Nothing where the device has
 * no haptics, or they are turned off. */
export function menuOpened(): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
}

/** Something copied to the clipboard: one light tap. Nothing where there are
 * no haptics. */
export function copied(): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

/** Something done from the phone has landed — a pull request merged: the
 * system's success tap. Nothing where there are no haptics. */
export function landed(): void {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}
