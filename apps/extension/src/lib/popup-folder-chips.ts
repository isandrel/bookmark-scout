/** How tall the popup and side panel's lists of folder chips may grow before they scroll. */

import { z } from 'zod';

const folderChipsConfig = readConfig(
  'ui/popup-folder-chips',
  z.strictObject({ max_height_fraction: z.number().gt(0).max(1) }),
);

/** Largest share of the popup's height a list of folder chips may take before it scrolls. */
export const FOLDER_CHIPS_MAX_HEIGHT_FRACTION = folderChipsConfig.max_height_fraction;
