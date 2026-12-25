import { useCallback, useEffect, useRef } from 'react';

/**
 * Switches the popup page between the popup and the side panel, from a click in `surface`.
 * Undefined where the browser cannot open the side panel, so no button shows.
 */
export function useSurfaceSwitch(surface: Surface): (() => void) | undefined {
  const { value: remember } = useSetting('toolbarClickFollowsSwitch');
  // Read ahead, because the browser opens the panel only from within the click.
  const windowId = useRef<number | undefined>(undefined);
  useEffect(() => {
    void browser.windows.getCurrent().then((current) => {
      windowId.current = current.id;
    });
  }, []);

  const onSwitch = useCallback(() => {
    if (windowId.current === undefined) return;
    switchSurface(surface, windowId.current, remember).catch((error) => {
      toast.error({ title: t('popup_switchFailed'), description: getErrorMessage(error) });
    });
  }, [remember, surface]);

  return canOpenSidePanel() ? onSwitch : undefined;
}
