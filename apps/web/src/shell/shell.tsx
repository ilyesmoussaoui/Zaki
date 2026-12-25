import {
  allows,
  LoadingLine,
  SETTINGS_SECTION,
  ShortcutBar,
  useShortcuts,
  visibleSections,
  type Shortcut,
  type SurfacePage,
} from '@zaki/ui';
import { lazy, Suspense, useState, type ComponentType } from 'react';
import { Route, Switch, useLocation } from 'wouter';
import { useAction, session as sessionApi } from '../api.js';
import { useT } from '../messages.js';
import { HomeScreen } from '../screens/home.js';
import { NotFound, PlannedPage, SectionScreen } from '../screens/section.js';
import { useSession } from '../session.js';
import { Banners } from './banners.js';
import { Header } from './header.js';
import { KeyboardHelp } from './keyboard-help.js';
import { Palette } from './palette.js';

/** Built screens, by path. A page of the surface list without one says when it comes. */
const SCREENS: Partial<Record<string, ComponentType>> = {
  '/settings/account': lazy(async () => ({
    default: (await import('../screens/account.js')).AccountScreen,
  })),
  '/settings/workstation': lazy(async () => ({
    default: (await import('../screens/workstation.js')).WorkstationScreen,
  })),
  '/settings/users': lazy(async () => ({
    default: (await import('../screens/users.js')).UsersScreen,
  })),
  '/settings/roles': lazy(async () => ({
    default: (await import('../screens/roles.js')).RolesScreen,
  })),
};

export function Shell() {
  const t = useT();
  const { access, dossier } = useSession();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState<'palette' | 'keys' | null>(null);
  const logout = useAction(sessionApi.logout, {
    onDone: () => {
      // A full reload drops every cached figure before the next person sits down.
      window.location.assign('/');
    },
  });

  // One list feeds the menu, the routes, the keys and the palette. What the company did not
  // buy, or this person may not see, is not in it, so its address answers like any wrong one.
  const sections = visibleSections(access);
  const settings = {
    ...SETTINGS_SECTION,
    pages: SETTINGS_SECTION.pages.filter((page) => allows(page, access)),
  };

  useShortcuts([
    {
      combo: 'Ctrl+K',
      label: t('shell.goTo'),
      run: () => {
        setOpen('palette');
      },
    },
    {
      combo: 'F1',
      label: t('shell.keys'),
      run: () => {
        setOpen('keys');
      },
    },
    {
      combo: 'Alt+0',
      label: t('shell.home'),
      quiet: true,
      run: () => {
        navigate('/');
      },
    },
    ...sections.slice(0, 9).map((section, index): Shortcut => ({
      combo: `Alt+${index + 1}`,
      label: t(section.label),
      quiet: true,
      run: () => {
        navigate(`/${section.key}`);
      },
    })),
  ]);

  const screenOf = (page: SurfacePage) => {
    const Screen = SCREENS[page.path];
    return Screen ? <Screen /> : <PlannedPage page={page} />;
  };
  return (
    <div className="flex min-h-dvh flex-col bg-desk">
      <Header
        sections={sections}
        onLogout={() => {
          logout.mutate({});
        }}
      />
      <Banners />
      <main key={dossier?.id} className="flex min-h-0 flex-1 flex-col px-4 pt-4">
        <Suspense fallback={<LoadingLine active />}>
          <Switch>
            <Route path="/">
              <HomeScreen sections={sections} />
            </Route>
            {[...sections, settings].flatMap((section) => [
              <Route key={section.key} path={`/${section.key}`}>
                <SectionScreen section={section} />
              </Route>,
              ...section.pages.map((page) => (
                <Route key={page.path} path={page.path}>
                  {screenOf(page)}
                </Route>
              )),
            ])}
            <Route>
              <NotFound />
            </Route>
          </Switch>
        </Suspense>
      </main>
      <ShortcutBar className="sticky bottom-0" />
      {open === 'palette' && (
        <Palette
          sections={[...sections, settings]}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'keys' && (
        <KeyboardHelp
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </div>
  );
}
