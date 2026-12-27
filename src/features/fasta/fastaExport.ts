import { downloadBlob, downloadText } from '../../lib/download';
import type { FastaEntry, SearchIssue } from '../search/types';

export async function downloadFastaWord(
  fastaEntries: FastaEntry[],
  fastaIssues: SearchIssue[],
) {
  const { Document, HeadingLevel, Packer, Paragraph, TextRun } =
    await import('docx');
  const lines = fastaEntries.flatMap((entry) => [
    `>${entry.title}`,
    entry.sequence,
    '',
  ]);
  const document = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: 'Результаты FASTA',
            heading: HeadingLevel.TITLE,
          }),
          ...lines.map(
            (line) =>
              new Paragraph({
                children: [new TextRun({ text: line, font: 'Courier New' })],
              }),
          ),
          ...fastaIssues.map(
            ({ query, message }) =>
              new Paragraph({ text: `${query}: ${message}` }),
          ),
        ],
      },
    ],
  });
  downloadBlob(await Packer.toBlob(document), 'fasta-results.docx');
}

export function downloadFastaText(fastaEntries: FastaEntry[]) {
  downloadText(fastaToText(fastaEntries), 'fasta-results.txt');
}

function fastaToText(entries: FastaEntry[]): string {
  return (
    entries.map(({ title, sequence }) => `>${title}\n${sequence}`).join('\n') +
    (entries.length ? '\n' : '')
  );
}
