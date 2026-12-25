import {
  allows,
  LoadingLine,
  SETTINGS_SECTION,
  ShortcutBar,
  useShortcuts,
  visibleSections,
  type Shortcut,
} from '@zaki/ui';
import { Suspense, useState } from 'react';
import { Route, Switch, useLocation } from 'wouter';
import { useAction, session as sessionApi } from '../api.js';
import { SCREENS } from '../areas.js';
import { useT } from '../messages.js';
import { HomeScreen } from '../screens/home.js';
import { NotFound, PlannedPage, SectionScreen } from '../screens/section.js';
import { useSession } from '../session.js';
import { Banners } from './banners.js';
import { Header } from './header.js';
import { KeyboardHelp } from './keyboard-help.js';
import { Palette } from './palette.js';
import { sectionCombo } from './section-key.js';
import { PrimaryActionProvider, PrimaryActionSlot } from './primary-action.js';

export function Shell() {
  return (
    <PrimaryActionProvider>
      <Frame />
    </PrimaryActionProvider>
  );
}

function Frame() {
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
    ...sections.flatMap((section, index): Shortcut[] => {
      const combo = sectionCombo(section, index);
      if (!combo) return [];
      return [
        {
          combo,
          label: t(section.label),
          quiet: true,
          run: () => {
            navigate(`/${section.key}`);
          },
        },
      ];
    }),
  ]);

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
              ...section.pages.map((page) => {
                const Screen = SCREENS[page.path];
                return Screen ? (
                  // A screen owns the addresses under its page: one document, one client.
                  <Route key={page.path} path={`${page.path}/*?`}>
                    <Screen />
                  </Route>
                ) : (
                  <Route key={page.path} path={page.path}>
                    <PlannedPage page={page} />
                  </Route>
                );
              }),
            ])}
            <Route>
              <NotFound />
            </Route>
          </Switch>
        </Suspense>
      </main>
      <ShortcutBar className="sticky bottom-0 z-10" end={<PrimaryActionSlot />} />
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
