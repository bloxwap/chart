'use client';

import { useRef } from 'react';
import { useDocsSearch } from 'fumadocs-core/search/client';
import { staticClient } from 'fumadocs-core/search/client/orama-static';
import {
  SearchDialog, SearchDialogClose, SearchDialogContent, SearchDialogHeader,
  SearchDialogIcon, SearchDialogInput, SearchDialogList, SearchDialogOverlay,
  type SharedProps,
} from 'fumadocs-ui/components/dialog/search';
import { Alert, EmptyState } from '@bloxwap/hig/react/status';
import { assetUrl } from '@/lib/site';

const searchClient = staticClient({ from: assetUrl('/search.json') });

function NoResults() {
  return <div role="status" className="search-empty"><EmptyState title="No results" description="Try a shorter or different term, or browse the documentation navigation." /></div>;
}

export default function StaticSearch(props: SharedProps) {
  const openerRef = useRef<HTMLElement | null>(null);
  const { search, setSearch, query } = useDocsSearch({
    client: searchClient,
  });
  return (
    <SearchDialog search={search} onSearchChange={setSearch} isLoading={query.isLoading} {...props}>
      <SearchDialogOverlay className="search-overlay" />
      <SearchDialogContent
        className="search-dialog"
        onOpenAutoFocus={() => {
          const active = document.activeElement;
          openerRef.current = active instanceof HTMLElement && !active.closest('[role="dialog"]') ? active : null;
        }}
        onCloseAutoFocus={(event) => {
          if (openerRef.current?.isConnected) {
            event.preventDefault();
            openerRef.current.focus();
          }
        }}
      >
        <SearchDialogHeader className="search-header"><SearchDialogIcon /><SearchDialogInput aria-label="Search documentation" /><SearchDialogClose /></SearchDialogHeader>
        <p role="status" className="hig-sr-only">{query.isLoading ? 'Searching…' : ''}</p>
        {query.error
          ? <div className="search-error"><Alert title="Search is unavailable" severity="error"><p>Use the documentation navigation, or close search and try again.</p></Alert></div>
          : <SearchDialogList className="search-results" items={query.data === 'empty' ? null : query.data} Empty={NoResults} />}
      </SearchDialogContent>
    </SearchDialog>
  );
}
