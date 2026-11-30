import type {
  PageEditRow,
  PageEditsSummaryRow,
  TopAuthorRow,
} from '../../domain/changes.repository.js';

export type GetPageEdits = {
  wiki: string;
  title: string;
  hours: number;
  summary: {
    edits: number;
    authors: number;
    botEdits: number;
    bytesDelta: number;
    topAuthors: {
      author: string;
      edits: number;
      share: number;
      bytesDelta: number;
      bot: boolean;
    }[];
    addingEdits: number;
    removingEdits: number;
  };
  edits: {
    time: string;
    author: string;
    bot: boolean;
    type: string;
    bytesDelta: number | null;
  }[];
};

export function toGetPageEdits(
  wiki: string,
  title: string,
  hours: number,
  summary: PageEditsSummaryRow,
  edits: PageEditRow[],
  topAuthors: TopAuthorRow[],
): GetPageEdits {
  return {
    wiki,
    title,
    hours,
    summary: {
      authors: Number(summary.authors),
      botEdits: Number(summary.bot_edits),
      bytesDelta: Number(summary.bytes_delta),
      edits: Number(summary.edits),
      addingEdits: Number(summary.adding_edits),
      removingEdits: Number(summary.removing_edits),
      topAuthors: topAuthors.map((row) => ({
        author: row.author,
        edits: Number(row.edits),
        share: Number(row.share),
        bytesDelta: Number(row.bytes_delta),
        bot: row.bot,
      })),
    },
    edits: edits.map((item) => ({
      author: item.author,
      bot: item.bot,
      bytesDelta: item.bytes_delta,
      time: item.event_time.toISOString(),
      type: item.type,
    })),
  };
}
