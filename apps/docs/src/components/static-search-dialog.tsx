"use client";

import { useStaticSearch } from "fumadocs-core/search/client";
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
} from "fumadocs-ui/components/dialog/search";
import type { SharedProps } from "fumadocs-ui/contexts/search";
import { createContext, useContext } from "react";

/** URL of the current language's static search index (`searchIndexUrl`). */
export const SearchIndexContext = createContext<string | undefined>(undefined);

/**
 * The search dialog over the current language's static search index, which the export writes for
 * each language. Fumadocs UI 17 dropped the default dialog's static mode, so the dialog is built
 * from its parts around `useStaticSearch`.
 */
export function StaticSearchDialog(props: SharedProps) {
  const from = useContext(SearchIndexContext);
  const search = useStaticSearch({ from });
  return (
    <SearchDialog {...search} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList />
      </SearchDialogContent>
    </SearchDialog>
  );
}
