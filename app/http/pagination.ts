export const listPageSize = 50;
export const briefOptionLimit = 100;

export function pageRows<Row, Cursor extends string>(rows: readonly Row[], getCursor: (row: Row) => Cursor) {
  const items = rows.slice(0, listPageSize);
  const last = items.at(-1);
  return {
    items,
    older: rows.length > listPageSize && last !== undefined ? getCursor(last) : undefined,
  };
}
