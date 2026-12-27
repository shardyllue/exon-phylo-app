export function EmptyState({
  isSearching,
  kind,
}: {
  isSearching: boolean;
  kind: string;
}) {
  return (
    <div className="empty-state">
      <span className="empty-mark">{isSearching ? '···' : '—'}</span>
      <p>
        {isSearching
          ? `Ожидание данных ${kind} из NCBI…`
          : `Данные ${kind} не получены`}
      </p>
    </div>
  );
}
