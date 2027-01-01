import { useState } from 'react';

interface PagedRows<Row> {
  pageRows: Row[];
  page: number;
  totalPages: number;
  showPrevious: () => void;
  showNext: () => void;
}

export const usePagedRows = <Row>(rows: Row[], pageSize: number): PagedRows<Row> => {
  const [page, setPage] = useState(0);
  const [pagedRows, setPagedRows] = useState(rows);

  if (pagedRows !== rows) {
    setPagedRows(rows);
    setPage(0);
  }

  const totalPages = Math.ceil(rows.length / pageSize);

  return {
    pageRows: rows.slice(page * pageSize, (page + 1) * pageSize),
    page,
    totalPages,
    showPrevious: () => setPage((current) => Math.max(0, current - 1)),
    showNext: () => setPage((current) => Math.min(totalPages - 1, current + 1)),
  };
};
