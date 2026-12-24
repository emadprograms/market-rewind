import { useEffect } from 'react';
import { useAccountStore } from '../store/useAccountStore';
import { useJournalStore } from '../store/useJournalStore';
import { journalRows } from '../lib/tradeJournal';

/** Copies every finished practice trade into the saved journal under the session date. */
export function useTradeJournalSync(selectedDate: string) {
  useEffect(() => {
    useJournalStore.getState().setCurrentDate(selectedDate);
  }, [selectedDate]);

  useEffect(() => {
    if (!selectedDate) return;
    const sync = (state: ReturnType<typeof useAccountStore.getState>['state']) => {
      useJournalStore.getState().record(journalRows(state, selectedDate));
    };
    sync(useAccountStore.getState().state);
    // entityRevision moves only when orders, fills or positions change, not on every quote.
    let last = useAccountStore.getState().entityRevision;
    return useAccountStore.subscribe((s) => {
      if (s.entityRevision === last) return;
      last = s.entityRevision;
      sync(s.state);
    });
  }, [selectedDate]);
}
