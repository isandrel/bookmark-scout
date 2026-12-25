/**
 * The controls for a folder setting and a list of folders (`type: 'folder'`): a searchable list of every folder a
 * bookmark can be saved in, by path, storing the folder's id. A folder deleted since it was chosen
 * stays visible as "Deleted folder", so the setting never silently changes.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { TokenChip } from '@/components/ui/token-input';

type FolderSettingSelectProps = {
  id: string;
  value: string;
  onChange: (folderId: string) => void;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
};

/** Every folder a bookmark can be saved in, by path, kept current; null while it loads. */
function useFolderOptions(): { value: string; label: string }[] | null {
  const [folders, setFolders] = useState<QuickSaveFolder[] | null>(null);
  const language = useLanguage();

  const load = useCallback(() => {
    fetchBookmarkTree()
      .then((tree) => setFolders([...indexWritableFolders(tree).values()]))
      .catch(() => setFolders([]));
  }, []);
  useEffect(load, [load]);
  useBookmarkEvents(load);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the labels follow the language t() shows.
  return useMemo(
    () =>
      folders?.map((folder) => ({
        value: folder.id,
        label: folder.path
          .map((title) => getBookmarkDisplayTitle(title))
          .join(FOLDER_PATH_SEPARATOR),
      })) ?? null,
    [folders, language],
  );
}

export function FolderSettingSelect({
  value,
  onChange,
  ...triggerProps
}: FolderSettingSelectProps) {
  const folders = useFolderOptions();
  const missing =
    value !== '' && folders !== null && !folders.some((option) => option.value === value);
  const options = [
    { value: '', label: t('settings_folderNotChosen') },
    ...(missing ? [{ value, label: t('settings_folderMissing') }] : []),
    ...(folders ?? []),
  ];

  return (
    <SearchableSelect
      {...triggerProps}
      className="w-full sm:w-settings-control"
      value={value}
      options={options}
      onValueChange={onChange}
      searchPlaceholder={t('select_searchPlaceholder')}
      emptyText={t('select_noMatches')}
    />
  );
}

/** The control for a list of folders: each as a removable chip, with a searchable list to add one. */
export function FolderListSetting({
  value,
  maxItems = Number.POSITIVE_INFINITY,
  onChange,
  ...triggerProps
}: Omit<FolderSettingSelectProps, 'value' | 'onChange'> & {
  value: readonly string[];
  maxItems?: number;
  onChange: (folderIds: string[]) => void;
}) {
  const folders = useFolderOptions();
  const labelOf = (id: string) =>
    folders?.find((option) => option.value === id)?.label ??
    (folders === null ? '…' : t('settings_folderMissing'));

  return (
    <div className="w-full space-y-2 sm:w-settings-control">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((id) => (
            <TokenChip
              key={id}
              label={labelOf(id)}
              onRemove={() => onChange(value.filter((other) => other !== id))}
            />
          ))}
        </div>
      )}
      {value.length < maxItems && (
        <SearchableSelect
          {...triggerProps}
          className="w-full"
          value=""
          options={[
            { value: '', label: t('settings_folderListAdd') },
            ...(folders ?? []).filter((option) => !value.includes(option.value)),
          ]}
          onValueChange={(id) => {
            if (id) onChange([...value, id]);
          }}
          searchPlaceholder={t('select_searchPlaceholder')}
          emptyText={t('select_noMatches')}
          ignoreClosedTyping
        />
      )}
    </div>
  );
}
