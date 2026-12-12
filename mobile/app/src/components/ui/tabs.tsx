// The bar of the app's own tabs at the foot of the screen, and a mark that
// carries a state's dot.

import { router } from 'expo-router';
import { type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showBeside, useSplit } from '../../lib/layout';
import { font, scaled, t } from '../../lib/theme';
import { surface } from './surface';
import { Gauge, Inbox, Sliders, Tree } from '../icons';

/** A mark with a state's dot on its corner, ringed in the colour it sits
 * on so the two read apart. No dot, just the mark. */
export function Marked({ children, dot, ring }: { children: ReactNode; dot?: string; ring: string }) {
  return (
    <View>
      {children}
      {dot ? <View style={[styles.markDot, { backgroundColor: dot, borderColor: ring }]} /> : null}
    </View>
  );
}

/** The places at the top of the app, as a floating bar at the bottom. On a
 * wide screen it floats at the foot of the sidebar instead, and the screens
 * beside it leave theirs out. */
export function TabBar({
  active,
  needs,
  sidebar,
  onAgain,
}: {
  active: 'worktrees' | 'needs' | 'usage' | 'settings';
  needs: number;
  sidebar?: boolean;
  /** The open tab pressed again. */
  onAgain?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const split = useSplit();
  if (split && !sidebar) return null;
  const tabs = [
    { key: 'worktrees', label: 'Worktrees', path: '/', icon: Tree },
    { key: 'usage', label: 'Usage', path: '/usage', icon: Gauge },
    { key: 'needs', label: 'Needs you', path: '/needs', icon: Inbox },
    { key: 'settings', label: 'Settings', path: '/settings', icon: Sliders },
  ] as const;
  // A float of icons, no words; the open tab is raised, as the desktop's
  // segmented track raises its chosen segment.
  return (
    <View style={styles.tabDock}>
      <View style={[styles.tabBar, { marginBottom: tabBarFoot(insets.bottom) }]}>
        {tabs.map(({ key, label, path, icon: Icon }) => {
          const on = key === active;
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={key === 'needs' && needs > 0 ? `${label}, ${needs}` : label}
              onPress={() => {
                if (on) {
                  onAgain?.();
                  return;
                }
                if (split) {
                  showBeside(path);
                  return;
                }
                // Usage sits on the stack over Worktrees, so a back gesture
                // returns to the list. The other tabs still replace in place.
                if (key === 'usage') {
                  router.push(path);
                  return;
                }
                // From Usage, down to the tabs under it and on to this one.
                // Replacing Usage put a second set of tabs on the stack over
                // the first, which stayed mounted under it, its Worktrees
                // still drawing every snapshot; another set for each visit.
                // Worktrees too: going back alone showed whichever tab Usage
                // was opened from, so Usage opened from Needs you went back
                // to Needs you.
                if (active === 'usage') {
                  router.dismissTo(path);
                  return;
                }
                router.replace(path);
              }}
              style={[styles.tab, on && styles.tabOn]}
            >
              <View>
                <Icon size={21} color={on ? t.text : t.dim} weight={on ? 1.7 : 1.6} />
                {key === 'needs' && needs > 0 ? (
                  <View style={styles.tabCount}>
                    <Text style={styles.tabCountText}>{needs}</Text>
                  </View>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Room a scrolling screen leaves under its content for the tab bar. */
export const TAB_BAR_ROOM = 104;

/** The tab bar's height, edge to edge. */
export const TAB_BAR_HEIGHT = 58;

/** How far the tab bar floats above the screen's foot, given the safe area's
 * inset there — what anything floating over it stands on. */
export function tabBarFoot(insetBottom: number): number {
  return Math.max(insetBottom - 10, 10);
}

const styles = StyleSheet.create({
  markDot: { position: 'absolute', right: -5, bottom: -5, width: 11, height: 11, borderRadius: 5.5, borderWidth: 2 },
  tabDock: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', pointerEvents: 'box-none' },
  tabBar: {
    height: TAB_BAR_HEIGHT,
    flexDirection: 'row',
    gap: 2,
    padding: 5,
    ...surface.float,
    borderRadius: 29,
  },
  tab: { width: 64, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  tabOn: { ...surface.chosen },
  tabCount: {
    position: 'absolute',
    top: -8,
    right: -10,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 5,
    borderRadius: 11,
    borderWidth: 2.5,
    borderColor: t.elevated,
    backgroundColor: t.attention,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabCountText: { fontFamily: font.chromeSemibold, fontSize: scaled(10.5), color: t.onAccent },
});
