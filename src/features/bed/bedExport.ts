import { downloadBlob, downloadText } from '../../lib/download';
import type { BedRow, SearchIssue } from '../search/types';

export async function downloadBedWord(
  bedRows: BedRow[],
  bedIssues: SearchIssue[],
) {
  const { Document, HeadingLevel, Packer, Paragraph } = await import('docx');
  const document = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            text: 'Результаты BED12',
            heading: HeadingLevel.TITLE,
          }),
          new Paragraph({
            text: 'Координаты BED: начало с нуля, конец не включается.',
          }),
          await createBedWordTable(bedRows),
          ...bedIssues.map(
            ({ query, message }) =>
              new Paragraph({ text: `${query}: ${message}` }),
          ),
        ],
      },
    ],
  });
  downloadBlob(await Packer.toBlob(document), 'bed-results.docx');
}

export function downloadBedText(bedRows: BedRow[]) {
  downloadText(bedRowsToText(bedRows), 'bed-results.txt');
}

function bedRowsToText(rows: BedRow[]): string {
  return (
    [
      '# BED12 · genomic coordinates, zero-based, half-open',
      ...rows.map(({ bed }) => bed),
    ].join('\n') + '\n'
  );
}

async function createBedWordTable(rows: BedRow[]) {
  const { Paragraph, Table, TableCell, TableRow, TextRun, WidthType } =
    await import('docx');
  const headers = [
    'CHROM',
    'CHROM START',
    'CHROM END',
    'NAME',
    'SCORE',
    'STRAND',
    'THICK START',
    'THICK END',
    'ITEM RGB',
    'BLOCK COUNT',
    'BLOCK SIZES',
    'BLOCK STARTS',
  ];
  const makeCell = (text: string, isHeader = false) =>
    new TableCell({
      children: [
        new Paragraph({ children: [new TextRun({ text, bold: isHeader })] }),
      ],
      shading: isHeader ? { fill: '263443' } : undefined,
    });
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: headers.map((header) => makeCell(header, true)),
        tableHeader: true,
      }),
      ...rows.map(
        ({ bed }) =>
          new TableRow({
            children: bed
              .split('\t')
              .slice(0, 12)
              .map((value) => makeCell(value)),
          }),
      ),
    ],
  });
}
